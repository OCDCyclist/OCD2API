
const { getStravaCredentials,
    getStravaTokens,
    isStravaTokenExpired,
    refreshStravaToken,
} = require('../db/stravaAdmin');
const {
    processRideStreams,
    getStravaIdForRideId,
    getRideIdForMostRecentMissingStreams,
    getRideIdForMostRecentRides,
} = require('../db/repository')('rides');
const { calculatePowerCurveMultiple } = require('../db/repository')('calculations');
const {
    getStravaActivityStreamsById,
} = require('../db/stravaRideData');
const { getFastifyLogger } = require('../logging/logger');

const updateMissingStreams = async (fastify, riderId) => {
    const log = getFastifyLogger(fastify);
    if (!Number.isInteger(riderId) || riderId <= 0) {
        throw new TypeError('riderId must be a positive integer');
    }

    const stravaCredentials = await getStravaCredentials(fastify);
    let tokens = await getStravaTokens(fastify, riderId);

    if (isStravaTokenExpired(tokens)) {
      tokens.accesstoken = await refreshStravaToken(fastify, riderId, tokens.refreshtoken, stravaCredentials.clientid, stravaCredentials.clientsecret);
    }

    let rides = undefined
    try{
        rides = await getRideIdForMostRecentMissingStreams(fastify, riderId);
    }
    catch(error){
        log.error({ err: error }, 'Unable to update streams');
        throw error;
    }

    let firstError;
    for(let i = 0; i < rides.length; i++){
        const ride = rides[i];
        try{
            const stravaidNumber = await getStravaIdForRideId(fastify, riderId, ride.rideid);
            const stravaRideDetail = await getStravaActivityStreamsById(tokens.accesstoken, stravaidNumber);
            await processRideStreams(fastify, riderId, ride.rideid, stravaidNumber, stravaRideDetail);
        }
        catch(error){
            log.error({ err: error, rideId: ride.rideid }, 'Error updating ride streams');
            firstError ??= error;
        }
    }
    if (firstError) throw firstError;
};

const updatePowerCurve = async (fastify, riderId) => {
    const log = getFastifyLogger(fastify);
    if (!Number.isInteger(riderId) || riderId <= 0) {
        throw new TypeError('riderId must be a positive integer');
    }

    const stravaCredentials = await getStravaCredentials(fastify);
    let tokens = await getStravaTokens(fastify, riderId);

    if (isStravaTokenExpired(tokens)) {
      tokens.accesstoken = await refreshStravaToken(fastify, riderId, tokens.refreshtoken, stravaCredentials.clientid, stravaCredentials.clientsecret);
    }

    let rides = undefined
    try{
        rides = await getRideIdForMostRecentRides(fastify, riderId);
    }
    catch(error){
        log.error({ err: error }, 'Unable to update power curves');
        throw error;
    }

    // Grouping rideids by year
    const groupedRides = rides.reduce((acc, { year, rideid }) => {
        const yearKey = year.toString();
        if (!acc[yearKey]) {
            acc[yearKey] = { year: parseInt(yearKey, 10), rideids: [] };
        }
        acc[yearKey].rideids.push(rideid);
    return acc;
    }, {});

    const resultArray = Object.values(groupedRides);

    let firstError;
    for(let i = 0; i < resultArray.length; i++){
        const yearToUpdate = resultArray[i];
        try{
            await calculatePowerCurveMultiple(fastify, riderId, yearToUpdate.rideids, yearToUpdate.year.toString());
        }
        catch(error){
            log.error({
                err: error,
                year: yearToUpdate.year,
                rideIds: yearToUpdate.rideids,
            }, 'Error updating power curve');
            firstError ??= error;
        }
    }
    if (firstError) throw firstError;
};

module.exports = {
    updateMissingStreams, updatePowerCurve
};

