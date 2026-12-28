'use strict';

function inject(src, id, message) {
  return new Promise((resolve) => {
    // Inject a script tag into the page to access methods of the window object
    const script = document.createElement('script');

    // Timeout in case the script fails to load (e.g. blocked by CSP)
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onMessage);
      script.remove();
      Content.driver('log', `[content] inject timeout for ${src}`);
      resolve([]);
    }, 3000);

    const onMessage = ({ data }) => {
      if (!data.wappalyzer || !data.wappalyzer[id]) {
        return;
      }

      clearTimeout(timeout);
      window.removeEventListener('message', onMessage);

      resolve(data.wappalyzer[id]);

      script.remove();
    };

    script.onload = () => {
      window.addEventListener('message', onMessage);

      window.postMessage({
        wappalyzer: message
      });
    };

    script.onerror = () => {
      clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
      Content.driver('log', `[content] inject script error for ${src}`);
      resolve([]);
    };

    script.setAttribute('src', chrome.runtime.getURL(src));

    document.body.appendChild(script);
  });
}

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

function getOwnKeys(obj, cache) {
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
}

function getJs(technologies) {
  return inject('js/js.js', 'js', {
    technologies: technologies
      .filter(
        ({ js }) => js && typeof js === 'object' && Object.keys(js).length
      )
      .map(({ name, js }) => {
        const chains = Object.keys(js);
        const wildcardExistence = chains.filter((chain) => {
          const idx = chain.indexOf('*');
          const patterns = js[chain];

          if (idx === -1 || idx !== chain.length - 1) {
            return false;
          }

          const prefix = chain.split('.').pop().slice(0, -1);

          return (
            prefix.length > 0 &&
            Array.isArray(patterns) &&
            patterns.length > 0 &&
            patterns.every((pattern) => pattern && pattern.value === '')
          );
        });
        const entry = { name, chains };

        if (wildcardExistence.length) {
          entry.wildcardExistence = wildcardExistence;
        }

        return entry;
      })
  });
}

async function getDom(technologies) {
  const _technologies = technologies
    .filter(({ dom }) => dom && dom.constructor === Object)
    .map(({ name, dom }) => ({ name, dom }));

  let keysCache = null;

  return [
    ...(await inject('js/dom.js', 'dom', {
      technologies: _technologies.filter(({ dom }) =>
        Object.values(dom)
          .flat()
          .some(({ properties }) => properties)
      )
    })),
    ..._technologies.reduce((technologies, { name, dom }) => {
      const toScalar = (value) =>
        typeof value === 'string' || typeof value === 'number'
          ? value
          : !!value;

      Object.keys(dom).forEach((selector) => {
        let nodes = [];

        try {
          nodes = document.querySelectorAll(selector);
        } catch (error) {
          Content.driver('error', error);
        }

        if (!nodes.length) {
          return;
        }

        dom[selector].forEach(({ exists, text, properties, attributes }) => {
          const propKeys = properties ? Object.keys(properties) : null;
          const matchedWildcard = new Set();
          const seenWildcard = new Map();
          const wildcardOnly =
            !exists &&
            !text &&
            !attributes &&
            propKeys &&
            propKeys.length > 0 &&
            propKeys.every((property) => {
              const pattern = properties[property];

              return (
                Boolean(getPropertyWildcard(property)) &&
                Boolean(pattern && pattern.value === '')
              );
            });

          for (const node of nodes) {
            if (wildcardOnly && matchedWildcard.size === propKeys.length) {
              break;
            }

            if (
              technologies.filter(({ name: _name }) => _name === name).length >=
              50
            ) {
              break;
            }

            if (
              exists &&
              technologies.findIndex(
                ({ name: _name, selector: _selector, exists }) =>
                  name === _name && selector === _selector && exists === ''
              ) === -1
            ) {
              technologies.push({
                name,
                selector,
                exists: ''
              });
            }

            if (text) {
              const value = (
                node.textContent ? node.textContent.trim() : ''
              ).slice(0, 1000000);

              if (
                value &&
                technologies.findIndex(
                  ({ name: _name, selector: _selector, text }) =>
                    name === _name && selector === _selector && text === value
                ) === -1
              ) {
                technologies.push({
                  name,
                  selector,
                  text: value
                });
              }
            }

            if (properties) {
              propKeys.forEach((property) => {
                const wildcard = getPropertyWildcard(property);

                if (wildcard === false) {
                  return;
                }

                if (wildcard) {
                  if (matchedWildcard.has(property)) {
                    return;
                  }

                  if (!keysCache) {
                    keysCache = new WeakMap();
                  }

                  const pattern = properties[property];
                  const existenceOnly = Boolean(
                    pattern && pattern.value === ''
                  );

                  for (const key of getOwnKeys(node, keysCache)) {
                    if (!key.startsWith(wildcard)) {
                      continue;
                    }

                    let value;

                    try {
                      value = node[key];
                    } catch (error) {
                      continue;
                    }

                    if (typeof value === 'undefined') {
                      continue;
                    }

                    const scalar = toScalar(value);

                    if (existenceOnly) {
                      matchedWildcard.add(property);
                      technologies.push({
                        name,
                        selector,
                        property,
                        value: scalar
                      });
                      break;
                    }

                    let seen = seenWildcard.get(property);

                    if (!seen) {
                      seen = new Set();
                      seenWildcard.set(property, seen);
                    }

                    if (!seen.has(scalar)) {
                      seen.add(scalar);
                      technologies.push({
                        name,
                        selector,
                        property,
                        value: scalar
                      });
                    }
                  }

                  return;
                }

                if (
                  Object.prototype.hasOwnProperty.call(node, property) &&
                  technologies.findIndex(
                    ({
                      name: _name,
                      selector: _selector,
                      property: _property,
                      value
                    }) =>
                      name === _name &&
                      selector === _selector &&
                      property === _property &&
                      value === toScalar(value)
                  ) === -1
                ) {
                  const value = node[property];

                  if (typeof value !== 'undefined') {
                    technologies.push({
                      name,
                      selector,
                      property,
                      value: toScalar(value)
                    });
                  }
                }
              });
            }

            if (attributes) {
              Object.keys(attributes).forEach((attribute) => {
                if (
                  node.hasAttribute(attribute) &&
                  technologies.findIndex(
                    ({
                      name: _name,
                      selector: _selector,
                      attribute: _atrribute,
                      value
                    }) =>
                      name === _name &&
                      selector === _selector &&
                      attribute === _atrribute &&
                      value === toScalar(value)
                  ) === -1
                ) {
                  const value = node.getAttribute(attribute);

                  technologies.push({
                    name,
                    selector,
                    attribute,
                    value: toScalar(value)
                  });
                }
              });
            }
          }
        });
      });

      return technologies;
    }, [])
  ];
}

const Content = {
  cache: {},
  language: '',

  analyzedRequires: [],
  isContextValid: true,

  /**
   * Initialise content script
   */
  async init() {
    const url = location.href;

    if (await Content.driver('isDisabledDomain', url)) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));

    try {
      // HTML
      let html = new XMLSerializer().serializeToString(document);

      // Discard the middle portion of HTML to avoid performance degradation on large pages
      const chunks = [];
      const maxCols = 2000;
      const maxRows = 3000;
      const rows = html.length / maxCols;

      for (let i = 0; i < rows; i += 1) {
        if (i < maxRows / 2 || i > rows - maxRows / 2) {
          chunks.push(html.slice(i * maxCols, (i + 1) * maxCols));
        }
      }

      html = chunks.join('\n');

      // Determine language based on the HTML lang attribute or content
      Content.language =
        document.documentElement.getAttribute('lang') ||
        document.documentElement.getAttribute('xml:lang') ||
        (await new Promise((resolve) =>
          chrome.i18n.detectLanguage
            ? chrome.i18n.detectLanguage(html, ({ languages }) =>
                resolve(
                  languages
                    .filter(({ percentage }) => percentage >= 75)
                    .map(({ language: lang }) => lang)[0]
                )
              )
            : resolve()
        ));

      const cookies = document.cookie.split('; ').reduce(
        (cookies, cookie) => ({
          ...cookies,
          [cookie.split('=').shift()]: [cookie.split('=').pop()]
        }),
        {}
      );

      // Text

      const text = document.body
        ? document.body.textContent.replace(/\s+/g, ' ').slice(0, 25000)
        : '';

      // CSS rules
      let css = [];

      try {
        for (const sheet of Array.from(document.styleSheets)) {
          for (const rules of Array.from(sheet.cssRules)) {
            css.push(rules.cssText);

            if (css.length >= 3000) {
              break;
            }
          }
        }
      } catch (error) {
        // Continue
      }

      css = css.join('\n');

      // Script tags
      const scriptNodes = Array.from(document.scripts);

      const scriptSrc = scriptNodes
        .filter(({ src }) => src && !src.startsWith('data:text/javascript;'))
        .map(({ src }) => src);

      const scripts = scriptNodes
        .map((node) => node.textContent)
        .filter((script) => script);

      // Meta tags
      const meta = Array.from(document.querySelectorAll('meta')).reduce(
        (metas, meta) => {
          const key =
            meta.getAttribute('name') || meta.getAttribute('property');

          if (key) {
            metas[key.toLowerCase()] = metas[key.toLowerCase()] || [];

            metas[key.toLowerCase()].push(meta.getAttribute('content'));
          }

          return metas;
        },
        {}
      );

      // Detect Google Ads
      if (/^(www\.)?google(\.[a-z]{2,3}){1,2}$/.test(location.hostname)) {
        const ads = document.querySelectorAll(
          '#tads [data-text-ad] a[data-pcu]'
        );

        for (const ad of ads) {
          Content.driver('detectTechnology', [ad.href, 'Google Ads']);
        }
      }

      // Detect Microsoft Ads
      if (/^(www\.)?bing\.com$/.test(location.hostname)) {
        const ads = document.querySelectorAll('.b_ad .b_adurl cite');

        for (const ad of ads) {
          const url = ad.textContent.split(' ')[0].trim();

          Content.driver('detectTechnology', [
            url.startsWith('http') ? url : `http://${url}`,
            'Microsoft Advertising'
          ]);
        }
      }

      // Detect Facebook Ads
      if (/^(www\.)?facebook\.com$/.test(location.hostname)) {
        const ads = document.querySelectorAll('a[aria-label="Advertiser"]');

        for (const ad of ads) {
          const urls = [
            ...new Set([
              `https://${decodeURIComponent(
                ad.href.split(/^.+\?u=https%3A%2F%2F/).pop()
              )
                .split('/')
                .shift()}`,

              `https://${ad.textContent.split('\n').pop()}`
            ])
          ];

          urls.forEach((url) =>
            Content.driver('detectTechnology', [url, 'Facebook Ads'])
          );
        }
      }

      Content.cache = { html, text, css, scriptSrc, scripts, meta, cookies };

      await Content.driver('onContentLoad', [
        url,
        Content.cache,
        Content.language
      ]);

      const technologies = await Content.driver('getTechnologies');

      await Content.onGetTechnologies(technologies);

      // Delayed second pass to capture async JS
      await new Promise((resolve) => setTimeout(resolve, 5000));

      const js = await getJs(technologies || []);

      await Content.driver('analyzeJs', [url, js || [], null, null]);
    } catch (error) {
      Content.driver('error', `[content] init error: ${error}`);
    }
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

    Content.driver('log', { source, func, args });

    if (!Content[func]) {
      Content.error(new Error(`Method does not exist: Content.${func}`));

      return;
    }

    Promise.resolve(Content[func].call(Content[func], ...(args || [])))
      .then(callback)
      .catch(Content.error);

    return !!callback;
  },

  driver(func, args) {
    return new Promise((resolve) => {
      // Check if extension context is still valid
      if (!Content.isContextValid) {
        resolve();
        return;
      }

      try {
        chrome.runtime.sendMessage(
          {
            source: 'content.js',
            func,
            args:
              args instanceof Error
                ? [args.toString()]
                : args
                  ? Array.isArray(args)
                    ? args
                    : [args]
                  : []
          },
          (response) => {
            if (chrome.runtime.lastError) {
              // Check if extension context was invalidated
              if (
                chrome.runtime.lastError.message.includes(
                  'Extension context invalidated'
                )
              ) {
                Content.isContextValid = false;
                resolve();
                return;
              }

              if (func === 'error') {
                resolve();
              } else {
                Content.driver(
                  'error',
                  new Error(
                    `${
                      chrome.runtime.lastError.message
                    }: Driver.${func}(${JSON.stringify(args)})`
                  )
                );
              }
            } else {
              resolve(response);
            }
          }
        );
      } catch (error) {
        // Handle case where chrome.runtime is not available
        Content.isContextValid = false;
        resolve();
      }
    });
  },

  async analyzeRequires(url, requires) {
    await Promise.all(
      requires.map(async ({ name, categoryId, technologies }) => {
        const id = categoryId ? `category:${categoryId}` : `technology:${name}`;

        if (
          !Content.analyzedRequires.includes(id) &&
          Object.keys(Content.cache).length
        ) {
          Content.analyzedRequires.push(id);

          await Promise.all([
            Content.onGetTechnologies(technologies, name, categoryId),
            Content.driver('onContentLoad', [
              url,
              Content.cache,
              Content.language,
              name,
              categoryId
            ])
          ]);
        }
      })
    );
  },

  /**
   * Callback for getTechnologies
   * @param {Array} technologies
   */
  async onGetTechnologies(technologies = [], requires, categoryRequires) {
    const url = location.href;

    const js = await getJs(technologies);
    const dom = await getDom(technologies);

    await Promise.all([
      Content.driver('analyzeJs', [
        url,
        js,
        requires || null,
        categoryRequires || null
      ]),
      Content.driver('analyzeDom', [url, dom, requires, categoryRequires])
    ]);
  }
};

// Enable messaging between scripts
chrome.runtime.onMessage.addListener(Content.onMessage);

if (/complete|interactive|loaded/.test(document.readyState)) {
  Content.init();
} else {
  document.addEventListener('DOMContentLoaded', Content.init);
}
