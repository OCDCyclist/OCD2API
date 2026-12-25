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
