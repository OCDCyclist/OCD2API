const fs = require('node:fs/promises');
const path = require('node:path');
const fastifyFactory = require('fastify');
const swagger = require('@fastify/swagger');
const registerRoutes = require('../routes');
const swaggerOptions = require('../contracts/swagger-options');

async function generateOpenApi() {
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async () => {});
  fastify.register(swagger, swaggerOptions);
  registerRoutes(fastify);

  try {
    await fastify.ready();
    const outputPath = path.join(__dirname, '..', 'contracts', 'openapi.json');
    await fs.writeFile(outputPath, `${JSON.stringify(fastify.swagger(), null, 2)}\n`);
  } finally {
    await fastify.close();
  }
}

generateOpenApi().catch((error) => {
  console.error('Failed to generate OpenAPI contract:', error);
  process.exitCode = 1;
});
