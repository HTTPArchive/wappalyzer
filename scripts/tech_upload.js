// A script to upload technologies, categories, and groups to BigQuery.

const fs = require('fs');
const path = require('path');
const { BigQuery } = require('@google-cloud/bigquery');

const bigquery = new BigQuery({ projectId: 'httparchive' });

const schemas = {
  technologies: {
    fields: [
      { name: 'name', type: 'STRING' },
      { name: 'categories', type: 'STRING', mode: 'REPEATED' },
      { name: 'website', type: 'STRING' },
      { name: 'description', type: 'STRING' },
      { name: 'icon', type: 'STRING' },
      { name: 'cpe', type: 'STRING' },
      { name: 'saas', type: 'BOOLEAN' },
      { name: 'oss', type: 'BOOLEAN' },
      { name: 'pricing', type: 'STRING', mode: 'REPEATED' },
      { name: 'implies', type: 'STRING', mode: 'REPEATED' },
      { name: 'requires', type: 'STRING', mode: 'REPEATED' },
      { name: 'requiresCategory', type: 'STRING', mode: 'REPEATED' },
      { name: 'excludes', type: 'STRING', mode: 'REPEATED' },
      {
        name: 'cookies',
        type: 'RECORD',
        mode: 'REPEATED',
        fields: [
          { name: 'name', type: 'STRING' },
          { name: 'value', type: 'STRING' }
        ]
      },
      {
        name: 'dom',
        type: 'RECORD',
        mode: 'REPEATED',
        fields: [
          { name: 'name', type: 'STRING' },
          { name: 'value', type: 'STRING' }
        ]
      },
      {
        name: 'dns',
        type: 'RECORD',
        mode: 'REPEATED',
        fields: [
          { name: 'name', type: 'STRING' },
          { name: 'value', type: 'STRING' }
        ]
      },
      {
        name: 'js',
        type: 'RECORD',
        mode: 'REPEATED',
        fields: [
          { name: 'name', type: 'STRING' },
          { name: 'value', type: 'STRING' }
        ]
      },
      {
        name: 'headers',
        type: 'RECORD',
        mode: 'REPEATED',
        fields: [
          { name: 'name', type: 'STRING' },
          { name: 'value', type: 'STRING' }
        ]
      },
      { name: 'text', type: 'STRING', mode: 'REPEATED' },
      { name: 'css', type: 'STRING', mode: 'REPEATED' },
      {
        name: 'probe',
        type: 'RECORD',
        mode: 'REPEATED',
        fields: [
          { name: 'name', type: 'STRING' },
          { name: 'value', type: 'STRING' }
        ]
      },
      { name: 'robots', type: 'STRING', mode: 'REPEATED' },
      { name: 'url', type: 'STRING', mode: 'REPEATED' },
      { name: 'xhr', type: 'STRING', mode: 'REPEATED' },
      {
        name: 'meta',
        type: 'RECORD',
        mode: 'REPEATED',
        fields: [
          { name: 'name', type: 'STRING' },
          { name: 'value', type: 'STRING' }
        ]
      },
      { name: 'scriptSrc', type: 'STRING', mode: 'REPEATED' },
      { name: 'scripts', type: 'STRING', mode: 'REPEATED' },
      { name: 'html', type: 'STRING', mode: 'REPEATED' }
    ]
  },
  categories: {
    fields: [
      { name: 'id', type: 'INT64' },
      { name: 'name', type: 'STRING' },
      { name: 'description', type: 'STRING' },
      { name: 'priority', type: 'INT64' },
      { name: 'groups', type: 'STRING', mode: 'REPEATED' }
    ]
  },
  groups: {
    fields: [
      { name: 'id', type: 'INT64' },
      { name: 'name', type: 'STRING' }
    ]
  }
};

const readJsonFiles = (directory) => {
  const files = fs.readdirSync(directory);
  return files.reduce((mergedData, file) => {
    const filePath = path.join(directory, file);
    const data = fs.readFileSync(filePath, 'utf8');
    return { ...mergedData, ...JSON.parse(data) };
  }, {});
};

const getArray = (value) =>
  typeof value === 'string' || typeof value === 'number'
    ? [String(value)]
    : Array.isArray(value)
      ? value.map((item) => String(item)).sort()
      : [];

const getRuleObject = (value) => {
  if (value === null || value === undefined) {
    return [];
  }
  if (typeof value === 'string') {
    return [{ name: value, value: null }];
  }
  if (Array.isArray(value)) {
    return value.map((key) => ({ name: String(key), value: null }));
  }
  if (typeof value === 'object') {
    return Object.keys(value).map((key) => {
      const entry = value[key];
      return {
        name: key,
        value:
          entry === null || entry === undefined
            ? null
            : typeof entry === 'object'
              ? JSON.stringify(entry)
              : String(entry)
      };
    });
  }
  return [];
};

const loadToBigQuery = async (
  data,
  tableName = 'technologies',
  datasetName = 'wappalyzer',
  writeDisposition = 'WRITE_TRUNCATE',
  sourceFormat = 'NEWLINE_DELIMITED_JSON'
) => {
  if (!data) {
    throw new Error(`No data to load to \`${datasetName}.${tableName}\`.`);
  }

  const schema = schemas[tableName];
  const options = { schema, sourceFormat, writeDisposition };
  const [job] = await bigquery
    .dataset(datasetName)
    .table(tableName)
    .load(data, options);

  if (job.status.errors && job.status.errors.length > 0) {
    console.error('Errors encountered:', job.status.errors);
    throw new Error(`Error loading data into ${datasetName}.${tableName}`);
  }

  console.log(
    `Loaded ${job.statistics.load.outputRows} rows into ${datasetName}.${tableName}`
  );
};

const main = async () => {
  const technologies = readJsonFiles('./src/technologies');
  const categories = JSON.parse(
    fs.readFileSync('./src/categories.json', 'utf8')
  );
  const groups = JSON.parse(fs.readFileSync('./src/groups.json', 'utf8'));

  const transformedTechnologies = Object.keys(technologies).map((key) => {
    const app = {
      name: key,
      categories: technologies[key].cats
        .map((category) => categories[category].name)
        .sort()
    };

    [
      'implies',
      'requires',
      'requiresCategory',
      'excludes',
      'pricing',
      'text',
      'css',
      'robots',
      'url',
      'xhr',
      'scriptSrc',
      'scripts',
      'html'
    ].forEach((field) => {
      app[field] = getArray(technologies[key][field]);
    });
    ['cookies', 'dom', 'dns', 'js', 'headers', 'probe', 'meta'].forEach(
      (field) => {
        app[field] = getRuleObject(technologies[key][field]);
      }
    );
    ['website', 'description', 'cpe', 'saas', 'oss'].forEach((field) => {
      app[field] = technologies[key][field];
    });

    // Handle icon field separately to ensure .png extension
    app.icon = technologies[key].icon
      ? `${technologies[key].icon.replace(/\.[^/.]+$/, '')}.png`
      : technologies[key].icon;

    return app;
  });

  const transformedTechnologiesJsonL = transformedTechnologies
    .map((line) => JSON.stringify(line))
    .join('\n');
  const technologiesFilePath = './transformedTechnologies.jsonl';
  fs.writeFileSync(technologiesFilePath, transformedTechnologiesJsonL);
  await loadToBigQuery(technologiesFilePath, 'technologies');
  fs.unlinkSync(technologiesFilePath);

  const transformedCategoriesJsonL = Object.entries(categories)
    .map(([id, value]) =>
      JSON.stringify({
        id: Number(id),
        name: value.name,
        description: value.description,
        priority: value.priority ?? null,
        groups: Array.isArray(value.groups)
          ? value.groups
              .map((groupId) => groups[String(groupId)]?.name)
              .filter(Boolean)
          : []
      })
    )
    .join('\n');
  const categoriesFilePath = './transformedCategories.jsonl';
  fs.writeFileSync(categoriesFilePath, transformedCategoriesJsonL);
  await loadToBigQuery(categoriesFilePath, 'categories');
  fs.unlinkSync(categoriesFilePath);

  const transformedGroupsJsonL = Object.entries(groups)
    .map(([id, value]) =>
      JSON.stringify({
        id: Number(id),
        name: value.name
      })
    )
    .join('\n');
  const groupsFilePath = './transformedGroups.jsonl';
  fs.writeFileSync(groupsFilePath, transformedGroupsJsonL);
  await loadToBigQuery(groupsFilePath, 'groups');
  fs.unlinkSync(groupsFilePath);
};

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = {
  getArray,
  getRuleObject,
  schemas
};
