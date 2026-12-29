// Incrementally syncs SVG/PNG icons from src/images/icons/ to GCS.
//
// For each source file, a SHA-256 hash is computed and compared against the
// hash stored in the GCS object's custom metadata (source-hash). Files whose
// hash hasn't changed are skipped. SVGs are converted to PNG via rsvg-convert
// before uploading; source PNGs are uploaded as-is.
//
// Usage:
//   npm run sync_icons                 — incremental (skip unchanged files)
//   npm run sync_icons -- --all        — force re-convert and re-upload all
//   node scripts/sync_icons.js f1 f2   — process only the given file paths

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const util = require('util');
const { execFile: execFileCallback } = require('child_process');
const { Storage } = require('@google-cloud/storage');

const execFile = util.promisify(execFileCallback);

const ICONS_DIR = './src/images/icons';
const GCS_BUCKET = 'httparchive';
const GCS_PREFIX = 'icons';
const CACHE_CONTROL = 'public, max-age=31536000, immutable';
const CONCURRENCY = 24;
const FORCE_ALL = process.argv.includes('--all');
const FILE_ARGS = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));

const storage = new Storage();
const bucket = storage.bucket(GCS_BUCKET);

/**
 * Compute the SHA-256 hex digest of a file's contents.
 * @param {string} filePath
 * @returns {string}
 */
function sha256(filePath) {
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Retrieve the source-hash stored in a GCS object's custom metadata.
 * Returns null if the object doesn't exist or has no hash stored.
 * @param {string} gcsPath
 * @returns {Promise<string|null>}
 */
async function getGcsHash(gcsPath) {
  try {
    const file = bucket.file(gcsPath);
    const [metadata] = await file.getMetadata();
    return metadata?.metadata?.['source-hash'] || null;
  } catch (e) {
    if (e.code === 404) return null;
    throw e;
  }
}

/**
 * Convert an SVG file to a 128×128 PNG using rsvg-convert.
 * Writes the PNG to a unique temporary path in os.tmpdir() and returns it.
 * @param {string} svgPath
 * @param {number} index
 * @returns {Promise<string>} path to the generated PNG
 */
async function convertSvgToPng(svgPath, index) {
  const tmpPng = path.join(
    os.tmpdir(),
    `wappalyzer-icon-${process.pid}-${index}.png`
  );
  await execFile('rsvg-convert', [
    svgPath,
    '-o',
    tmpPng,
    '-w',
    '128',
    '-h',
    '128'
  ]);
  return tmpPng;
}

/**
 * Upload a local file to GCS, storing the source hash in custom metadata.
 * @param {string} localPath
 * @param {string} gcsPath
 * @param {string} sourceHash
 */
async function uploadToGcs(localPath, gcsPath, sourceHash) {
  await bucket.upload(localPath, {
    destination: gcsPath,
    metadata: {
      cacheControl: CACHE_CONTROL,
      metadata: {
        'source-hash': sourceHash
      }
    }
  });
}

function isSupportedIcon(filePath) {
  const name = path.basename(filePath);
  const ext = path.extname(name).toLowerCase();
  return (ext === '.svg' || ext === '.png') && !name.startsWith('.');
}

function resolveIconPaths() {
  if (FILE_ARGS.length > 0) {
    return FILE_ARGS.filter(
      (filePath) => isSupportedIcon(filePath) && fs.existsSync(filePath)
    );
  }
  return fs
    .readdirSync(ICONS_DIR)
    .filter((f) => isSupportedIcon(f))
    .map((f) => path.join(ICONS_DIR, f));
}

async function main() {
  const iconPaths = resolveIconPaths();

  console.log(
    `Found ${iconPaths.length} icon files (--all=${FORCE_ALL}, concurrency=${CONCURRENCY}). Processing...`
  );

  if (iconPaths.length === 0) {
    console.log('\nDone. Uploaded: 0, Skipped: 0, Failed: 0');
    return;
  }

  let nextIndex = 0;
  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  let consecutiveFailures = 0;
  let processed = 0;
  let aborted = false;

  async function processIcon(filePath, index) {
    const name = path.basename(filePath);
    const ext = path.extname(name).toLowerCase();
    const basename = path.basename(name, path.extname(name));
    const gcsPath = `${GCS_PREFIX}/${basename}.png`;
    let tmpPng = null;

    try {
      const localHash = sha256(filePath);

      if (!FORCE_ALL) {
        const gcsHash = await getGcsHash(gcsPath);
        if (gcsHash === localHash) {
          skipped++;
          consecutiveFailures = 0;
          return;
        }
      }

      let pngPath;
      if (ext === '.svg') {
        tmpPng = await convertSvgToPng(filePath, index);
        pngPath = tmpPng;
      } else {
        pngPath = filePath;
      }

      await uploadToGcs(pngPath, gcsPath, localHash);
      console.log(`  ✓ ${name} → gs://${GCS_BUCKET}/${gcsPath}`);
      uploaded++;
      consecutiveFailures = 0;
    } catch (e) {
      console.error(`  ✗ ${name}: ${e.message}`);
      failed++;
      consecutiveFailures++;
      if (consecutiveFailures >= 10 && !aborted) {
        aborted = true;
        console.error(
          `\n[Abort] Encountered ${consecutiveFailures} consecutive failures. Aborting sync to prevent endless retries.`
        );
      }
    } finally {
      if (tmpPng && fs.existsSync(tmpPng)) {
        fs.unlinkSync(tmpPng);
      }
      processed++;
      if (processed % 200 === 0 || processed === iconPaths.length) {
        console.log(
          `[Progress] Processed ${processed}/${iconPaths.length} files (uploaded: ${uploaded}, skipped: ${skipped}, failed: ${failed})`
        );
      }
    }
  }

  async function worker() {
    while (!aborted) {
      const index = nextIndex++;
      if (index >= iconPaths.length) return;
      await processIcon(iconPaths[index], index);
    }
  }

  const workerCount = Math.min(CONCURRENCY, iconPaths.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  console.log(
    `\nDone. Uploaded: ${uploaded}, Skipped: ${skipped}, Failed: ${failed}`
  );

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
