const fs = require('fs');
const { argv } = require('node:process');
const WebPageTest = require('webpagetest');

const isDirectRun = require.main === module;

const wptServer = process.env.WPT_SERVER;
const wptApiKey = process.env.WPT_API_KEY;
const prNumber = parseInt(process.env.PR_NUMBER, 10);
const hasWptConfig = Boolean(wptServer && wptApiKey && !isNaN(prNumber));

let wpt;
if (hasWptConfig) {
  wpt = new WebPageTest(wptServer, wptApiKey);
}

/**
 * Runs a WebPageTest (WPT) test for a given URL.
 *
 * @param {string} url - The URL to run the test on.
 * @returns {Promise<object>} A promise that resolves with a test result JSON.
 * @throws {Error} If the test run fails or the response status code is not 200.
 */
function runWPTTest(url) {
  if (!hasWptConfig) {
    const error =
      'Missing required environment variables: WPT_SERVER, WPT_API_KEY, and PR_NUMBER';
    if (isDirectRun) {
      console.error(error);
      process.exit(1);
    }
    throw new Error(error);
  }

  const options = { key: wptApiKey, wappalyzerPR: prNumber };

  return new Promise((resolve, reject) => {
    wpt.runTestAndWait(url, options, (error, response) => {
      if (error || response.statusCode !== 200) {
        console.error(`WPT test run for ${url} failed:`);

        console.error(error || response);
        reject(error || response);
      } else {
        const technologies = {
          detected: response.data.runs['1'].firstView.detected,
          detected_apps: response.data.runs['1'].firstView.detected_apps,
          detected_technologies:
            response.data.runs['1'].firstView.detected_technologies
        };

        fs.appendFileSync(
          'test-results.md',
          `<details>
<summary><strong>WPT test run for ${url}</strong></summary>

WPT test run results: ${response.data.summary}
Detected technologies:
\`\`\`json
${JSON.stringify(technologies, null, 4)}
\`\`\`
</details>\n\n`
        );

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

if (isDirectRun) {
  const cliUrls = argv.slice(2).filter(Boolean);
  const urls =
    cliUrls.length > 0 ? cliUrls : getTestWebsites(process.env.PR_BODY || '');

  if (urls.length === 0) {
    console.log('No test websites found.');
  } else {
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

module.exports = { runWPTTest, getTestWebsites };
