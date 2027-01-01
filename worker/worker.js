const { isMainThread, parentPort, workerData } = require('worker_threads');
const fs = require('fs/promises');
const path = require('path');
const { Pool } = require('pg');
const { isRiderId, isIntegerValue } = require('../utility/general');
const { getLogger } = require('../logging/logger');
const { processRideData } = require('../processing/processRideData');

const inputDir = path.resolve(__dirname, '../data/activities/input');
const processedDir = path.resolve(__dirname, '../data/activities/output');
const workerLogger = getLogger().child({ component: 'worker' });
const logWorkerEvent = (action, field, value) => workerLogger.info({ action, [field]: value });

async function processRideFile(file, options) {
  const {
    filesystem = fs,
    inputDirectory = inputDir,
    processedDirectory = processedDir,
    pool,
    rideProcessor = processRideData,
    logger = logWorkerEvent,
  } = options;

  if (path.extname(file).toLowerCase() !== '.json') {
    return false;
  }

  const filePath = path.join(inputDirectory, file);
  const stats = await filesystem.stat(filePath);
  if (!stats.isFile()) {
    return false;
  }

  const pieces = file.split('-');
  if (pieces.length !== 4) {
    logger('Invalid file name format', 'file', file);
    return false;
  }

  const riderId = Number.parseInt(pieces[1], 10);
  const rideId = Number.parseInt(pieces[2], 10);
  if (!isRiderId(riderId) || !isIntegerValue(rideId)) {
    logger('Invalid rider or ride ID', 'file', file);
    return false;
  }

  logger('Started processing', 'file', file);
  const jsonData = await filesystem.readFile(filePath, 'utf8');
  const data = JSON.parse(jsonData);
  await rideProcessor({ pg: pool }, riderId, rideId, data);

  const processedPath = path.join(processedDirectory, file);
  await filesystem.rename(filePath, processedPath);
  return true;
}

async function watchForFiles(options) {
  const {
    filesystem = fs,
    inputDirectory = inputDir,
    processedDirectory = processedDir,
    pool,
    rideProcessor = processRideData,
    logger = logWorkerEvent,
    shouldStop = () => false,
    wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  } = options;

  while (!shouldStop()) {
    try {
      const files = await filesystem.readdir(inputDirectory);
      for (const file of files) {
        if (shouldStop()) break;
        await processRideFile(file, {
          filesystem,
          inputDirectory,
          processedDirectory,
          pool,
          rideProcessor,
          logger,
        });
      }
    } catch (error) {
      logger('Error watching files', 'file', error.message);
    }

    if (!shouldStop()) {
      await wait(5000);
    }
  }

  logger('Worker thread stopped processing files', 'worker', 'worker');
}

async function startWorker(options = {}) {
  const threadParentPort = options.threadParentPort ?? parentPort;
  if (!threadParentPort) {
    throw new Error('Worker parent port is unavailable');
  }

  const PoolClass = options.PoolClass ?? Pool;
  const pool = new PoolClass(options.dbConfig ?? workerData?.dbConfig);
  let isShuttingDown = false;
  let resumePendingWait;

  const wait = options.wait ?? ((milliseconds) => new Promise((resolve) => {
    let timer;
    const resume = () => {
      if (timer) clearTimeout(timer);
      if (resumePendingWait === resume) resumePendingWait = null;
      resolve();
    };
    timer = setTimeout(resume, milliseconds);
    resumePendingWait = resume;
  }));

  threadParentPort.on('message', (message) => {
    if (message?.type === 'shutdown') {
      isShuttingDown = true;
      resumePendingWait?.();
    }
  });

  try {
    await watchForFiles({
      ...options,
      pool,
      wait,
      shouldStop: () => isShuttingDown,
    });
  } finally {
    await pool.end();
  }
}

if (!isMainThread) {
  startWorker().catch((error) => {
    workerLogger.error({ err: error }, 'Worker failed');
  });
}

module.exports = { processRideFile, startWorker, watchForFiles };
