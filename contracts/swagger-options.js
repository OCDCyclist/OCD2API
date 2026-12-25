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
  transform: ({ schema = {}, url }) => ({
    schema: {
      ...schema,
      hide: schema.hide ?? Object.keys(schema).length === 0,
    },
    url,
  }),
};
