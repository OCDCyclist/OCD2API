
async function checkRoutes(fastify, options) {
  fastify.get('/checkAccess', {
    preValidation: [fastify.authenticate],
    schema: {
      tags: ['system'],
      operationId: 'checkAccess',
      summary: 'Verify authenticated API access',
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: 'string',
          description: 'Access verification message',
        },
      },
    },
  }, async (request, reply) => {
    return reply.code(200).send("Access is verified");
  });
}

module.exports = checkRoutes;
