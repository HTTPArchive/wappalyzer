'use strict';

const {
  setTechnologies,
  setCategories,
  analyze,
  analyzeManyToMany,
  resolve,
  getTechnology
} = Wappalyzer;
const { promisify, getOption, setOption, globEscape } = Utils;

const expiry = 1000 * 60 * 60 * 48;

const maxHostnames = 100;

const hostnameIgnoreList =
  /\b((local|dev(elop(ment)?)?|sandbox|stag(e|ing)?|preprod|production|preview|internal|test(ing)?|[^a-z]demo(shop)?|cache)[.-]|dev\d|localhost|((wappalyzer|google|bing|baidu|microsoft|duckduckgo|facebook|adobe|twitter|reddit|yahoo|wikipedia|amazon|amazonaws|youtube|stackoverflow|github|stackexchange|w3schools|twitch)\.)|(live|office|herokuapp|shopifypreview)\.com|\.local|\.test|\.netlify\.app|ngrok|web\.archive\.org|zoom\.us|^([0-9.]+|[\d.]+)$|^([a-f0-9:]+:+)+[a-f0-9]+$)/;

const xhrDebounce = [];

let initDone;

const initPromise = new Promise((resolve) => {
  initDone = resolve;
});

function getPropertyWildcard(property) {
  const idx = property.indexOf('*');

  if (idx === -1) {
    return null;
  }

  if (idx !== property.length - 1) {
    return false;
  }

  const prefix = property.slice(0, -1);

  return prefix.length ? prefix : false;
}

function getChainWildcard(chain) {
  const idx = chain.indexOf('*');

  if (idx === -1) {
    return null;
  }

  if (idx !== chain.length - 1) {
    return false;
  }

  const parts = chain.split('.');
  const prefix = parts.pop().slice(0, -1);

  return prefix.length ? { parentParts: parts, prefix } : false;
}

function getWildcardExistence(js) {
  return Object.keys(js).filter((chain) => {
    const patterns = js[chain];

    return (
      Boolean(getChainWildcard(chain)) &&
      Array.isArray(patterns) &&
      patterns.length > 0 &&
      patterns.every((pattern) => pattern && pattern.value === '')
    );
  });
}

function recordBestWildcard(wildcardBest, key, detections) {
  for (const detection of detections) {
    const prev = wildcardBest.get(key);
    const conf = detection.pattern.confidence;
    const prevConf = prev ? prev.pattern.confidence : -1;
    const sameConf = prev && conf === prevConf;
    const higherConf = prev && conf > prevConf;
    const longerVer =
      prev && (detection.version || '').length > (prev.version || '').length;

    if (!prev || higherConf || (sameConf && longerVer)) {
      wildcardBest.set(key, detection);
    }
  }
}

function getRequiredTechnologies(name, categoryId) {
  if (name) {
    const req = Wappalyzer.requires.find(({ name: _name }) => _name === name);
    return req ? req.technologies : undefined;
  } else if (categoryId) {
    const req = Wappalyzer.categoryRequires.find(
      ({ categoryId: _categoryId }) => _categoryId === categoryId
    );
    return req ? req.technologies : undefined;
  }
  return undefined;
}

function getOrCreateUrlCache(pageUrl) {
  if (!Driver.cache.urls[pageUrl]) {
    Driver.cache.urls[pageUrl] = {
      detections: [],
      hits: 0,
      https: pageUrl.startsWith('https://'),
      analyzedScripts: [],
      analyzedScriptSrc: [],
      analyzedXhr: [],
      dateTime: Date.now()
    };
  }

  return Driver.cache.urls[pageUrl];
}

async function resolveTabUrl(request, { topFrameOnly = false } = {}) {
  if (!(request.tabId >= 0)) {
    return null;
  }

  if (request.documentLifecycle && request.documentLifecycle !== 'active') {
    return null;
  }

  if (
    request.frameType &&
    request.frameType !== 'outermost_frame' &&
    request.frameType !== 'sub_frame'
  ) {
    return null;
  }

  const isTopFrame = request.frameType
    ? request.frameType === 'outermost_frame'
    : request.frameId === 0;

  if (topFrameOnly && !isTopFrame) {
    return null;
  }

  try {
    const tab = await promisify(chrome.tabs, 'get', request.tabId);

    if (!tab || !tab.url) {
      return null;
    }

    const { protocol, origin } = new URL(tab.url);

    if (protocol !== 'http:' && protocol !== 'https:') {
      return null;
    }

    if (isTopFrame) {
      const sourceUrl =
        request.originUrl || request.documentUrl || request.initiator;

      if (sourceUrl && sourceUrl !== 'null') {
        try {
          const sourceParsed = new URL(sourceUrl);

          if (sourceParsed.origin !== origin) {
            return null;
          }
        } catch (error) {
          // Ignore non-URL initiators
        }
      }
    }

    return tab.url.split('#')[0];
  } catch (error) {
    return null;
  }
}

const Driver = {
  /**
   * Initialise driver
   */
  async init() {
    await Driver.loadTechnologies();

    Driver.cache = {
      urls: {},
      robots: await getOption('robots', {})
    };

    const { version } = chrome.runtime.getManifest();
    const previous = await getOption('version');
    await setOption('version', version);
    if (!previous) {
      await Driver.clearCache();
    }

    initDone();
  },

  /**
   * Log debug messages to the console
   * @param {String} message
   * @param {String} source
   * @param {String} type
   */
  log(message, source = 'driver', type = 'log') {
    console[type](message);
  },

  /**
   * Log errors to the console
   * @param {String} error
   * @param {String} source
   */
  error(error, source = 'driver') {
    Driver.log(error, source, 'error');
  },

  /**
   * Load technologies and categories into memory
   */
  async loadTechnologies() {
    try {
      const categories = await (
        await fetch(chrome.runtime.getURL('categories.json'))
      ).json();

      let technologies = {};

      for (const index of Array(27).keys()) {
        const character = index ? String.fromCharCode(index + 96) : '_';

        technologies = {
          ...technologies,
          ...(await (
            await fetch(chrome.runtime.getURL(`technologies/${character}.json`))
          ).json())
        };
      }

      Object.keys(technologies).forEach((name) => {
        delete technologies[name].description;
        delete technologies[name].cpe;
        delete technologies[name].pricing;
        delete technologies[name].website;
      });

      setTechnologies(technologies);
      setCategories(categories);
    } catch (error) {
      Driver.error(error);
    }
  },

  /**
   * Get all categories
   */
  getCategories() {
    return Wappalyzer.categories;
  },

  /**
   * Perform a HTTP POST request
   * @param {String} url
   * @param {String} body
   */
  post(url, body) {
    return fetch(url, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        'Content-Type': 'application/json'
      }
    });
  },

  /**
   * Wrapper for analyze
   */
  analyze(...args) {
    return analyze(...args);
  },

  /**
   * Analyse JavaScript variables
   * @param {String} url
   * @param {Array} js
   */
  async analyzeJs(url, js, requires, categoryRequires, sender) {
    const technologies =
      getRequiredTechnologies(requires, categoryRequires) ||
      Wappalyzer.technologies;

    let mainWorldJs = [];
    try {
      if (sender && sender.tab && sender.tab.id) {
        // Only include technologies that actually have JS patterns
        const jsTechs = technologies
          .filter(
            ({ js }) =>
              js && typeof js === 'object' && Object.keys(js).length > 0
          )
          .map(({ name, js }) => {
            const wildcardExistence = getWildcardExistence(js);
            const entry = { name, chains: Object.keys(js) };

            if (wildcardExistence.length) {
              entry.wildcardExistence = wildcardExistence;
            }

            return entry;
          });

        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: sender.tab.id },
          world: 'MAIN',
          args: [jsTechs],
          func: (techs) => {
            const toScalar = (value) =>
              typeof value === 'string' || typeof value === 'number'
                ? value
                : !!value;

            const getWildcard = (chain) => {
              const idx = chain.indexOf('*');

              if (idx === -1) {
                return null;
              }

              if (idx !== chain.length - 1) {
                return false;
              }

              const parts = chain.split('.');
              const prefix = parts.pop().slice(0, -1);

              return prefix.length ? { parentParts: parts, prefix } : false;
            };

            const isObjectLike = (value) =>
              Boolean(value) &&
              (typeof value === 'object' || typeof value === 'function');

            const getOwnKeys = (obj, cache) => {
              let keys = cache.get(obj);

              if (!keys) {
                try {
                  keys = Object.keys(obj);
                } catch (error) {
                  keys = [];
                }

                cache.set(obj, keys);
              }

              return keys;
            };

            let keysCache = null;

            return techs.reduce(
              (accumulated, { name, chains, wildcardExistence }) => {
                const existenceSet = wildcardExistence
                  ? new Set(wildcardExistence)
                  : null;

                chains.forEach((chain) => {
                  const wildcard = getWildcard(chain);

                  if (wildcard === false) {
                    return;
                  }

                  if (wildcard) {
                    let target = window;

                    try {
                      for (const part of wildcard.parentParts) {
                        if (isObjectLike(target) && part in target) {
                          target = target[part];
                        } else {
                          target = undefined;
                          break;
                        }
                      }
                    } catch (error) {
                      target = undefined;
                    }

                    if (!isObjectLike(target)) {
                      return;
                    }

                    if (!keysCache) {
                      keysCache = new WeakMap();
                    }

                    const existenceOnly = Boolean(
                      existenceSet && existenceSet.has(chain)
                    );
                    const seen = existenceOnly ? null : new Set();

                    for (const key of getOwnKeys(target, keysCache)) {
                      if (!key.startsWith(wildcard.prefix)) {
                        continue;
                      }

                      let value;

                      try {
                        value = target[key];
                      } catch (error) {
                        continue;
                      }

                      const scalar = toScalar(value);

                      if (existenceOnly) {
                        accumulated.push({ name, chain, value: scalar });
                        break;
                      }

                      if (!seen.has(scalar)) {
                        seen.add(scalar);
                        accumulated.push({ name, chain, value: scalar });
                      }
                    }

                    return;
                  }

                  const parts = chain.split('.');
                  let value = window;
                  for (const part of parts) {
                    if (value && typeof value === 'object' && part in value) {
                      value = value[part];
                    } else {
                      value = undefined;
                      break;
                    }
                  }
                  if (value !== undefined) {
                    accumulated.push({
                      name,
                      chain,
                      value: toScalar(value)
                    });
                  }
                });
                return accumulated;
              },
              []
            );
          }
        });

        mainWorldJs = result || [];
      } else {
        mainWorldJs = js || [];
      }
    } catch (error) {
      Driver.error(error);
      mainWorldJs = js || [];
    }

    const results = [];
    const wildcardBest = new Map();

    mainWorldJs.forEach(({ name, chain, value }) => {
      const technology = technologies.find(({ name: _name }) => name === _name);

      if (!technology) {
        return;
      }

      const detections = analyzeManyToMany(technology, 'js', {
        [chain]: [value]
      });

      if (getChainWildcard(chain)) {
        recordBestWildcard(wildcardBest, `${name}\0${chain}`, detections);
      } else {
        for (const detection of detections) {
          results.push(detection);
        }
      }
    });

    wildcardBest.forEach((detection) => results.push(detection));

    return Driver.onDetect(url, results);
  },

  /**
   * Analyse DOM nodes
   * @param {String} url
   * @param {Array} dom
   */
  analyzeDom(url, dom, requires, categoryRequires) {
    const technologies =
      getRequiredTechnologies(requires, categoryRequires) ||
      Wappalyzer.technologies;

    const results = [];
    const wildcardBest = new Map();

    dom.forEach(
      ({ name, selector, exists, text, property, attribute, value }) => {
        const technology = technologies.find(
          ({ name: _name }) => name === _name
        );

        if (!technology) {
          return;
        }

        let detections = [];

        if (typeof exists !== 'undefined') {
          detections = analyzeManyToMany(technology, 'dom.exists', {
            [selector]: ['']
          });
        } else if (typeof text !== 'undefined') {
          detections = analyzeManyToMany(technology, 'dom.text', {
            [selector]: [text]
          });
        } else if (typeof property !== 'undefined') {
          detections = analyzeManyToMany(
            technology,
            `dom.properties.${property}`,
            {
              [selector]: [value]
            }
          );

          if (getPropertyWildcard(property)) {
            const key = `${name}\0${selector}\0${property}`;
            recordBestWildcard(wildcardBest, key, detections);
            return;
          }
        } else if (typeof attribute !== 'undefined') {
          detections = analyzeManyToMany(
            technology,
            `dom.attributes.${attribute}`,
            {
              [selector]: [value]
            }
          );
        }

        for (const detection of detections) {
          results.push(detection);
        }
      }
    );

    wildcardBest.forEach((detection) => results.push(detection));

    return Driver.onDetect(url, results);
  },

  /**
   * Force a technology detection by URL and technology name
   * @param {String} url
   * @param {String} name
   */
  detectTechnology(url, name) {
    const technology = getTechnology(name);

    return Driver.onDetect(url, [
      { technology, pattern: { regex: '', confidence: 100 }, version: '' }
    ]);
  },

  /**
   * Enable scripts to call Driver functions through messaging
   * @param {Object} message
   * @param {Object} sender
   * @param {Function} callback
   */
  onMessage({ source, func, args }, sender, callback) {
    if (!func) {
      return;
    }

    if (func !== 'log') {
      Driver.log({ source, func, args });
    }

    if (!Driver[func]) {
      Driver.error(new Error(`Method does not exist: Driver.${func}`));

      return;
    }

    new Promise(async (resolve) => {
      await initPromise;

      resolve(Driver[func].call(Driver[func], ...(args || []), sender));
    })
      .then(callback)
      .catch(Driver.error);

    return !!callback;
  },

  async content(url, func, args) {
    const [tab] = await promisify(chrome.tabs, 'query', {
      url: globEscape(url)
    });

    if (!tab) {
      return;
    }

    if (tab.status !== 'complete') {
      throw new Error(`Tab ${tab.id} not ready for sendMessage: ${tab.status}`);
    }

    return new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(
        tab.id,
        {
          source: 'driver.js',
          func,
          args: args ? (Array.isArray(args) ? args : [args]) : []
        },
        (response) => {
          chrome.runtime.lastError
            ? func === 'error'
              ? resolve()
              : Driver.error(
                  new Error(
                    `${
                      chrome.runtime.lastError.message
                    }: Driver.${func}(${JSON.stringify(args)})`
                  )
                )
            : resolve(response);
        }
      );
    });
  },

  /**
   * Analyse response headers
   * @param {Object} request
   */
  async onWebRequestComplete(request) {
    if (request.responseHeaders) {
      if (await Driver.isDisabledDomain(request.url)) {
        return;
      }

      const headers = {};

      try {
        await new Promise((resolve) => setTimeout(resolve, 500));

        const [tab] = await promisify(chrome.tabs, 'query', {
          url: globEscape(request.url)
        });

        if (tab) {
          request.responseHeaders.forEach((header) => {
            const name = header.name.toLowerCase();

            headers[name] = headers[name] || [];

            headers[name].push(
              (header.value || header.binaryValue || '').toString()
            );
          });

          Driver.onDetect(request.url, analyze({ headers })).catch(
            Driver.error
          );
        }
      } catch (error) {
        Driver.error(error);
      }
    }
  },

  /**
   * Analyse scripts
   * @param {Object} request
   */
  async onScriptRequestComplete(request) {
    const [pageUrl] = await Promise.all([
      resolveTabUrl(request, { topFrameOnly: true }),
      initPromise
    ]);

    if (
      !pageUrl ||
      (await Driver.isDisabledDomain(pageUrl)) ||
      (await Driver.isDisabledDomain(request.url))
    ) {
      return;
    }

    const cache = getOrCreateUrlCache(pageUrl);

    if (!cache.analyzedScriptSrc) {
      cache.analyzedScriptSrc = [];
    }

    if (!cache.analyzedScripts) {
      cache.analyzedScripts = [];
    }

    if (
      !cache.analyzedScriptSrc.includes(request.url) &&
      cache.analyzedScriptSrc.length < 1000
    ) {
      cache.analyzedScriptSrc.push(request.url);

      Driver.onDetect(pageUrl, analyze({ scriptSrc: [request.url] })).catch(
        Driver.error
      );
    }

    if (
      cache.analyzedScripts.length >= 25 ||
      cache.analyzedScripts.includes(request.url)
    ) {
      return;
    }

    cache.analyzedScripts.push(request.url);

    try {
      const response = await fetch(request.url);

      if (!response.ok) {
        return;
      }

      const scripts = (await response.text()).slice(0, 500000);

      Driver.onDetect(pageUrl, analyze({ scripts })).catch(Driver.error);
    } catch (error) {
      // Ignore failed or blocked script fetches
    }
  },

  /**
   * Analyse XHR, fetch, and ping request URLs (hostname and pathname)
   * @param {Object} request
   */
  async onXhrRequestComplete(request) {
    if (await Driver.isDisabledDomain(request.url)) {
      return;
    }

    let target;

    try {
      const parsed = new URL(request.url);

      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        !parsed.hostname
      ) {
        return;
      }

      target = `${parsed.hostname.toLowerCase()}${parsed.pathname || '/'}`;
    } catch (error) {
      return;
    }

    const [pageUrl] = await Promise.all([resolveTabUrl(request), initPromise]);

    if (!pageUrl || (await Driver.isDisabledDomain(pageUrl))) {
      return;
    }

    const debounceKey = `${pageUrl}\0${target}`;

    if (!xhrDebounce.includes(debounceKey)) {
      xhrDebounce.push(debounceKey);

      setTimeout(() => {
        const index = xhrDebounce.indexOf(debounceKey);

        if (index !== -1) {
          xhrDebounce.splice(index, 1);
        }

        const cache = getOrCreateUrlCache(pageUrl);

        if (!cache.analyzedXhr) {
          cache.analyzedXhr = [];
        }

        if (
          !cache.analyzedXhr.includes(target) &&
          cache.analyzedXhr.length < 1000
        ) {
          cache.analyzedXhr.push(target);

          Driver.onDetect(pageUrl, analyze({ xhr: target })).catch(
            Driver.error
          );
        }
      }, 1000);
    }
  },

  /**
   * Process return values from content.js
   * @param {String} url
   * @param {Object} items
   * @param {String} language
   */
  async onContentLoad(url, items, language, requires, categoryRequires) {
    try {
      items.cookies = items.cookies || {};

      //
      (
        await promisify(chrome.cookies, 'getAll', {
          url
        })
      ).forEach(
        ({ name, value }) => (items.cookies[name.toLowerCase()] = [value])
      );

      // Change Google Analytics 4 cookie from _ga_XXXXXXXXXX to _ga_*
      Object.keys(items.cookies).forEach((name) => {
        if (/_ga_[A-Z0-9]+/.test(name)) {
          items.cookies['_ga_*'] = items.cookies[name];

          delete items.cookies[name];
        }
      });

      const technologies = getRequiredTechnologies(requires, categoryRequires);

      await Driver.onDetect(
        url,
        analyze({ url, ...items }, technologies),
        language,
        true
      );
    } catch (error) {
      Driver.error(error);
    }
  },

  /**
   * Get all technologies
   */
  getTechnologies() {
    return Wappalyzer.technologies;
  },

  /**
   * Check if Wappalyzer has been disabled for the domain
   */
  async isDisabledDomain(url) {
    return false;
  },

  /**
   * Callback for detections
   * @param {String} url
   * @param {Array} detections
   * @param {String} language
   * @param {Boolean} incrementHits
   */
  async onDetect(
    url,
    detections = [],
    language,
    incrementHits = false,
    analyzeRequires = true
  ) {
    if (!url || !detections.length) {
      return;
    }

    url = url.split('#')[0];

    const { hostname, pathname } = new URL(url);

    // Cache detections
    const cache = (Driver.cache.urls[url] = {
      detections: [],
      hits: incrementHits ? 0 : 1,
      https: url.startsWith('https://'),
      analyzedScripts: [],
      ...(Driver.cache.urls[url] || []),
      dateTime: Date.now()
    });

    // Remove duplicates
    cache.detections = cache.detections
      .concat(detections)
      .filter(({ technology }) => technology)
      .filter(
        (
          {
            technology: { name },
            pattern: { regex, value },
            confidence,
            version
          },
          index,
          detections
        ) =>
          detections.findIndex(
            ({
              technology: { name: _name },
              pattern: { regex: _regex, value: _value },
              confidence: _confidence,
              version: _version
            }) =>
              name === _name &&
              version === _version &&
              confidence === _confidence &&
              value === _value &&
              (!regex || regex.toString() === _regex.toString())
          ) === index
      )
      .map((detection) => {
        if (
          detections.find(
            ({ technology: { slug } }) => slug === detection.technology.slug
          )
        ) {
          detection.lastUrl = url;
        }

        return detection;
      });

    // Track if technology was identified on website's root path
    detections.forEach(({ technology: { name } }) => {
      const detection = cache.detections.find(
        ({ technology: { name: _name } }) => name === _name
      );

      detection.rootPath = detection.rootPath || pathname === '/';
    });

    const resolved = resolve(cache.detections).map((detection) => detection);

    // Look for technologies that require other technologies to be present on the page
    const requires = [
      ...Wappalyzer.requires.filter(({ name }) =>
        resolved.some(({ name: _name }) => _name === name)
      ),
      ...Wappalyzer.categoryRequires.filter(({ categoryId }) =>
        resolved.some(({ categories }) =>
          categories.some(({ id }) => id === categoryId)
        )
      )
    ];

    try {
      await Driver.content(url, 'analyzeRequires', [url, requires]);
    } catch (error) {
      // Continue
    }

    await Driver.setIcon(url, resolved);

    cache.hits += incrementHits ? 1 : 0;
    cache.language = cache.language || language;

    // Expire cache
    Driver.cache.urls = Object.keys(Driver.cache.urls)
      .sort((a, b) =>
        Driver.cache.urls[a].dateTime > Driver.cache.urls[b].dateTime ? -1 : 1
      )
      .reduce((urls, u) => {
        const cache = Driver.cache.urls[u];

        if (
          cache.dateTime > Date.now() - expiry &&
          Object.keys(urls).length < maxHostnames
        ) {
          urls[u] = cache;
        }

        return urls;
      }, {});

    Driver.log({ hostname, technologies: resolved });
  },

  /**
   * Update the extension icon
   * @param {String} url
   * @param {Object} technologies
   */
  async setIcon(url, technologies = []) {
    if (await Driver.isDisabledDomain(url)) {
      technologies = [];
    }

    const dynamicIcon = await getOption('dynamicIcon', true);
    const badge = await getOption('badge', true);

    let icon = 'default.svg';

    const _technologies = technologies.filter(
      ({ slug }) => slug !== 'cart-functionality'
    );

    if (dynamicIcon) {
      const pinnedCategory = parseInt(await getOption('pinnedCategory'), 10);

      const pinned = _technologies.find(({ categories }) =>
        categories.some(({ id }) => id === pinnedCategory)
      );

      ({ icon } = pinned || _technologies[0] || { icon });
    }

    if (!url) {
      return;
    }

    let tabs = [];

    try {
      tabs = await promisify(chrome.tabs, 'query', {
        url: globEscape(url)
      });
    } catch (error) {
      // Continue
    }

    tabs.forEach(({ id: tabId }) => {
      chrome.action.setBadgeText(
        {
          tabId,
          text:
            badge && _technologies.length ? _technologies.length.toString() : ''
        },
        () => {}
      );

      chrome.action.setIcon(
        {
          tabId,
          path: chrome.runtime.getURL(
            `../images/icons/${
              /\.svg$/i.test(icon)
                ? `converted/${icon.replace(/\.svg$/, '.png')}`
                : icon
            }`
          )
        },
        () => {}
      );
    });
  },

  /**
   * Get the detected technologies for the current tab
   */
  async getDetections() {
    const [tab] = await promisify(chrome.tabs, 'query', {
      active: true,
      currentWindow: true
    });

    if (!tab) {
      Driver.error(new Error('getDetections: no active tab found'));

      return;
    }

    const { url } = tab;

    if (await Driver.isDisabledDomain(url)) {
      await Driver.setIcon(url, []);

      return;
    }

    // Force a fresh scan on the active tab's content script with a 500ms timeout
    try {
      await Promise.race([
        chrome.tabs.sendMessage(tab.id, {
          source: 'index.js',
          func: 'onGetTechnologies',
          args: [Wappalyzer.technologies]
        }),
        new Promise((resolve) => setTimeout(resolve, 500))
      ]);
    } catch (error) {
      // Content script not loaded/ready or target page is restricted (e.g. chrome://)
    }

    const pageUrl = url.split('#')[0];

    const cache = Driver.cache.urls?.[pageUrl];

    const resolved = cache ? resolve(cache.detections) : [];

    await Driver.setIcon(url, resolved);

    return resolved;
  },

  /**
   * Fetch the website's robots.txt rules
   * @param {String} hostname
   * @param {Boolean} secure
   */
  async getRobots(hostname, secure = false) {
    if (
      !(await getOption('tracking', true)) ||
      hostnameIgnoreList.test(hostname)
    ) {
      return [];
    }

    if (typeof Driver.cache.robots[hostname] !== 'undefined') {
      return Driver.cache.robots[hostname];
    }

    try {
      Driver.cache.robots[hostname] = await Promise.race([
        new Promise(async (resolve) => {
          const response = await fetch(
            `http${secure ? 's' : ''}://${hostname}/robots.txt`
          );

          if (!response.ok) {
            Driver.log(`getRobots: ${response.statusText} (${hostname})`);

            resolve('');
          }

          let agent;

          resolve(
            (await response.text()).split('\n').reduce((disallows, line) => {
              let matches = /^User-agent:\s*(.+)$/i.exec(line.trim());

              if (matches) {
                agent = matches[1].toLowerCase();
              } else if (agent === '*' || agent === 'wappalyzer') {
                matches = /^Disallow:\s*(.+)$/i.exec(line.trim());

                if (matches) {
                  disallows.push(matches[1]);
                }
              }

              return disallows;
            }, [])
          );
        }),
        new Promise((resolve) => setTimeout(() => resolve(''), 5000))
      ]);

      Driver.cache.robots = Object.keys(Driver.cache.robots)
        .slice(-50)
        .reduce(
          (cache, hostname) => ({
            ...cache,
            [hostname]: Driver.cache.robots[hostname]
          }),
          {}
        );

      await setOption('robots', Driver.cache.robots);

      return Driver.cache.robots[hostname];
    } catch (error) {
      Driver.error(error);
    }
  },

  /**
   * Check if the website allows indexing of a URL
   * @param {String} href
   */
  async checkRobots(href) {
    const url = new URL(href);

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('Invalid protocol');
    }

    const robots = await Driver.getRobots(
      url.hostname,
      url.protocol === 'https:'
    );

    if (robots.some((disallowed) => url.pathname.indexOf(disallowed) === 0)) {
      throw new Error('Disallowed');
    }
  },

  /**
   * Clear caches
   */
  async clearCache() {
    Driver.cache.urls = {};
  }
};

chrome.action.setBadgeBackgroundColor({ color: '#6B39BD' }, () => {});

chrome.webRequest.onCompleted.addListener(
  Driver.onWebRequestComplete,
  { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] },
  ['responseHeaders']
);

chrome.webRequest.onCompleted.addListener(Driver.onScriptRequestComplete, {
  urls: ['http://*/*', 'https://*/*'],
  types: ['script']
});

chrome.webRequest.onCompleted.addListener(Driver.onXhrRequestComplete, {
  urls: ['http://*/*', 'https://*/*'],
  types: ['xmlhttprequest', 'ping']
});

chrome.tabs.onUpdated.addListener(async (id, { status, url }) => {
  if (status === 'complete') {
    ({ url } = await promisify(chrome.tabs, 'get', id));
  }

  if (url) {
    const pageUrl = url.split('#')[0];

    const cache = Driver.cache?.urls?.[pageUrl];

    const resolved = cache ? resolve(cache.detections) : [];

    await Driver.setIcon(url, resolved);
  }
});

// Enable messaging between scripts
chrome.runtime.onMessage.addListener(Driver.onMessage);

Driver.init();
