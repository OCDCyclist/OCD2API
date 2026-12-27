const fs = require('node:fs');
const path = require('node:path');

const gearRoutePath = fs.existsSync(path.join(__dirname, 'gear.ts'))
  ? './gear.ts'
  : './gear';
const ridersRoutePath = fs.existsSync(path.join(__dirname, 'riders.ts'))
  ? './riders.ts'
  : './riders';
const clusterRoutePath = fs.existsSync(path.join(__dirname, 'cluster.ts'))
  ? './cluster.ts'
  : './cluster';
const dashboardRoutePath = fs.existsSync(path.join(__dirname, 'dashboard.ts'))
  ? './dashboard.ts'
  : './dashboard';
const referenceRoutePath = fs.existsSync(path.join(__dirname, 'reference.ts'))
  ? './reference.ts'
  : './reference';
const segmentsRoutePath = fs.existsSync(path.join(__dirname, 'segments.ts'))
  ? './segments.ts'
  : './segments';
const userRoutePath = fs.existsSync(path.join(__dirname, 'user.ts'))
  ? './user.ts'
  : './user';
const ocdsRoutePath = fs.existsSync(path.join(__dirname, 'ocds.ts'))
  ? './ocds.ts'
  : './ocds';
const ridesRoutePath = fs.existsSync(path.join(__dirname, 'rides.ts'))
  ? './rides.ts'
  : './rides';
const stravaRoutePath = fs.existsSync(path.join(__dirname, 'strava.ts'))
  ? './strava.ts'
  : './strava';

const routePlugins = [
  require('./check'),
  require(clusterRoutePath),
  require(dashboardRoutePath),
  require(ocdsRoutePath),
  require(ridersRoutePath),
  require(ridesRoutePath),
  require(referenceRoutePath),
  require(segmentsRoutePath),
  require(stravaRoutePath),
  require(userRoutePath),
  require(gearRoutePath),
];

function registerRoutes(fastify) {
  for (const routePlugin of routePlugins) {
    fastify.register(routePlugin);
  }
}

module.exports = registerRoutes;
