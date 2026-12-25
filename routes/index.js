const routePlugins = [
  require('./check'),
  require('./cluster'),
  require('./dashboard'),
  require('./ocds'),
  require('./riders'),
  require('./rides'),
  require('./reference'),
  require('./segments'),
  require('./strava'),
  require('./user'),
  require('./gear'),
];

function registerRoutes(fastify) {
  for (const routePlugin of routePlugins) {
    fastify.register(routePlugin);
  }
}

module.exports = registerRoutes;
