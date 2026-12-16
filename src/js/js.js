(function () {
  try {
    const onMessage = ({ data }) => {
      if (!data.wappalyzer || !data.wappalyzer.technologies) {
        return;
      }

      const { technologies } = data.wappalyzer;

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

      postMessage({
        wappalyzer: {
          js: technologies.reduce(
            (technologies, { name, chains, wildcardExistence }) => {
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
                    for (const method of wildcard.parentParts) {
                      if (
                        isObjectLike(target) &&
                        Object.prototype.hasOwnProperty.call(target, method)
                      ) {
                        target = target[method];
                      } else {
                        target = '__UNDEFINED__';
                        break;
                      }
                    }
                  } catch (error) {
                    target = '__UNDEFINED__';
                  }

                  if (target === '__UNDEFINED__' || !isObjectLike(target)) {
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
                      technologies.push({ name, chain, value: scalar });
                      break;
                    }

                    if (!seen.has(scalar)) {
                      seen.add(scalar);
                      technologies.push({ name, chain, value: scalar });
                    }
                  }

                  return;
                }

                const value = chain
                  .split('.')
                  .reduce(
                    (value, method) =>
                      value &&
                      value instanceof Object &&
                      Object.prototype.hasOwnProperty.call(value, method)
                        ? value[method]
                        : '__UNDEFINED__',
                    window
                  );

                if (value !== '__UNDEFINED__') {
                  technologies.push({
                    name,
                    chain,
                    value: toScalar(value)
                  });
                }
              });

              return technologies;
            },
            []
          )
        }
      });
    };

    addEventListener('message', onMessage, { once: true });
  } catch (e) {
    // Fail quietly
  }
})();
