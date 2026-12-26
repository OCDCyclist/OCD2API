module.exports = {
  openapi: {
    info: {
      title: 'OCD2API',
      version: '1.0.0',
      description: 'HTTP contract for the OCD2API service.',
    },
    tags: [
      {
        name: 'system',
        description: 'API access and service status.',
      },
      {
        name: 'rides',
        description: 'Ride lists, detail, and metrics.',
      },
      { name: 'segments', description: 'Segments and segment efforts.' },
      { name: 'clusters', description: 'Cluster definitions and centroids.' },
      { name: 'gear', description: 'Bike and equipment records.' },
      { name: 'user', description: 'Rider settings, goals, zones, and analytics.' },
      { name: 'reference', description: 'Reference performance levels.' },
      { name: 'dashboard', description: 'Rider dashboard summaries.' },
      { name: 'trends', description: 'Cumulative and historical rider trends.' },
      { name: 'authentication', description: 'Rider authentication and credentials.' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
    },
  },
  transform: ({ schema = {}, url, route }) => {
    const transformedSchema = {
      ...schema,
      ...route?.config?.openapi,
    };
    return {
      schema: {
        ...transformedSchema,
        hide: transformedSchema.hide ?? Object.keys(transformedSchema).length === 0,
      },
      url,
    };
  },
};
