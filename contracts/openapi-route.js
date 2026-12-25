function registerOpenApiRoute(fastify) {
  fastify.get('/openapi.json', { schema: { hide: true } }, async () => fastify.swagger());
}

module.exports = registerOpenApiRoute;
