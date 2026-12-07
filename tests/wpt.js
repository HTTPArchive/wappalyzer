const fs = require('fs');
const { argv } = require('node:process');

const isDirectRun = require.main === module;

let cachedWPTConfig;

/**
 * Lazily initializes and returns the WebPageTest client and configuration.
 *
 * @returns {{ wpt: object, wptApiKey: string, prNumber: number }}
 * @throws {Error} If required environment variables are missing.
 */
function getWPTConfig() {
  if (cachedWPTConfig) {
    return cachedWPTConfig;
  }

  const wptServer = process.env.WPT_SERVER;
  const wptApiKey = process.env.WPT_API_KEY;
  const prNumber = parseInt(process.env.PR_NUMBER);

  if (!wptServer || !wptApiKey || isNaN(prNumber)) {
    throw new Error(
      'Missing required environment variables: WPT_SERVER, WPT_API_KEY, and PR_NUMBER'
    );
  }

  const WebPageTest = require('webpagetest');
  cachedWPTConfig = {
    wpt: new WebPageTest(wptServer, wptApiKey),
    wptApiKey,
    prNumber
  };

  return cachedWPTConfig;
}

/**
 * Runs a WebPageTest (WPT) test for a given URL.
 *
 * @param {string} url - The URL to run the test on.
 * @returns {Promise<object>} A promise that resolves with a test result JSON.
 * @throws {Error} If the test run fails or the response status code is not 200.
 */
function runWPTTest(url) {
  const { wpt, wptApiKey, prNumber } = getWPTConfig();
  const options = { key: wptApiKey, wappalyzerPR: prNumber };

  return new Promise((resolve, reject) => {
    wpt.runTestAndWait(url, options, (error, response) => {
      if (error || response.statusCode !== 200) {
        console.error(`WPT test run for ${url} failed:`);

        console.error(error || response);
        reject(error || response);
      } else {
        const firstView = response.data.runs['1'].firstView;
        const summary = {
          detected: firstView.detected,
          detected_apps: firstView.detected_apps
        };
        const full = {
          ...summary,
          detected_technologies: firstView.detected_technologies
        };
        const formatResult = (data) => `<details>
<summary><strong>WPT test run for ${url}</strong></summary>

WPT test run results: ${response.data.summary}
Detected technologies:
\`\`\`json
${JSON.stringify(data, null, 4)}
\`\`\`
</details>\n\n`;

        fs.appendFileSync('test-results.md', formatResult(summary));
        fs.appendFileSync('test-results-full.md', formatResult(full));

        resolve(response.data);
      }
    });
  });
}

const MAX_TEST_URLS = 5;

/**
 * Extracts up to MAX_TEST_URLS https:// URLs following "**Test websites**:"
 * in a PR body.
 *
 * @param {string} prBody - The pull request description body.
 * @returns {string[]} Extracted URLs.
 */
function getTestWebsites(prBody) {
  if (!prBody) {
    return [];
  }

  const lines = prBody.split(/\r?\n/);
  const startIndex = lines.findIndex((line) =>
    line.includes('**Test websites**:')
  );
  if (startIndex === -1) {
    return [];
  }

  const urlPattern = /(https:\/\/[^\s]+)/;
  const urls = [];
  for (let i = startIndex + 1; i < lines.length; i++) {
    const match = lines[i].match(urlPattern);
    if (match) {
      urls.push(match[1]);
      if (urls.length >= MAX_TEST_URLS) {
        break;
      }
    }
  }
  return urls;
}

/**
 * Returns whether the extracted test websites list changed and is non-empty.
 *
 * @param {string} prevBody - The previous pull request description body.
 * @param {string} currBody - The current pull request description body.
 * @returns {boolean} True if currBody has test URLs that differ from prevBody.
 */
function hasTestWebsitesChanged(prevBody, currBody) {
  const prevUrls = getTestWebsites(prevBody);
  const currUrls = getTestWebsites(currBody);
  return (
    currUrls.length > 0 && JSON.stringify(prevUrls) !== JSON.stringify(currUrls)
  );
}

if (isDirectRun) {
  if (argv.includes('--check')) {
    const shouldRun =
      process.env.EVENT_ACTION !== 'edited' ||
      hasTestWebsitesChanged(process.env.PR_BODY_PREV, process.env.PR_BODY);
    if (process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `should_run=${shouldRun}\n`);
    }
    console.log(`should_run=${shouldRun}`);
  } else {
    const cliUrls = argv.slice(2).filter(Boolean);
    const urls =
      cliUrls.length > 0 ? cliUrls : getTestWebsites(process.env.PR_BODY || '');

    if (urls.length === 0) {
      console.log('No test websites found.');
    } else {
      try {
        getWPTConfig();
      } catch (error) {
        console.error(error.message);
        process.exit(1);
      }

      Promise.all(
        urls.map((url) => {
          console.log(`Starting WPT test for ${url}`);
          return runWPTTest(url);
        })
      ).catch(() => {
        process.exit(1);
      });
    }
  }
}

module.exports = { runWPTTest, getTestWebsites, hasTestWebsitesChanged };
