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

      const getWildcard = (property) => {
        const idx = property.indexOf('*');

        if (idx === -1) {
          return null;
        }

        if (idx !== property.length - 1) {
          return false;
        }

        const prefix = property.slice(0, -1);

        return prefix.length ? prefix : false;
      };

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

      removeEventListener('message', onMessage);

      postMessage({
        wappalyzer: {
          dom: technologies.reduce((technologies, { name, dom }) => {
            try {
              Object.keys(dom).forEach((selector) => {
                let nodes = [];

                try {
                  nodes = document.querySelectorAll(selector);
                } catch (error) {
                  // Continue
                }

                if (!nodes.length) {
                  return;
                }

                dom[selector].forEach(({ properties }) => {
                  if (!properties) {
                    return;
                  }

                  const propKeys = Object.keys(properties);
                  const matchedWildcard = new Set();
                  const seenWildcard = new Map();
                  const wildcardOnly =
                    propKeys.length > 0 &&
                    propKeys.every((property) => {
                      const pattern = properties[property];

                      return (
                        Boolean(getWildcard(property)) &&
                        Boolean(pattern && pattern.value === '')
                      );
                    });

                  for (const node of nodes) {
                    if (
                      wildcardOnly &&
                      matchedWildcard.size === propKeys.length
                    ) {
                      break;
                    }

                    propKeys.forEach((property) => {
                      const wildcard = getWildcard(property);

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
                        Object.prototype.hasOwnProperty.call(node, property)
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
                });
              });
            } catch (error) {
              // Fail quietly
            }

            return technologies;
          }, [])
        }
      });
    };

    addEventListener('message', onMessage);
  } catch (e) {
    // Fail quietly
  }
})();
