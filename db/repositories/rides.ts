import type { FastifyInstance } from 'fastify';
import type { operations } from '../../contracts/openapi';

const { DateTime } = require('luxon');
const { getFastifyLogger } = require('../../logging/logger');
type RideListRow = operations['getRidesLastMonth']['responses'][200]['content']['application/json'][number];
type RideMetricRow = operations['getRideMetricsById']['responses'][200]['content']['application/json'][number];
type StravaRide = Record<string, unknown> & { id: number; gear_id: number };
type StravaRideStream = Record<string, unknown>;
type RideUpdates = Record<string, unknown>;
type RiderId = string | number;

const xss = require('xss');
const dayjs = require('dayjs');
const { isInteger } = require('mathjs');
const zlib = require('zlib');
const { isRiderId, isIntegerValue, isFastify, isValidDate } = require('../../utility/general');
const { convertGearIdToOCD } = require('../stravaRideData');
const { convertToImperial } = require('../../utility/strava');
const { getFilenameFromPath, getSortedPropertyNames } = require('../../utility/fileUtilities');
const { writeActivityFileToBucket } = require('../../utility/bucketUtilities');
const { decompressIntBuffer, decompressFloatBuffer } = require('../../utility/compression');
const { formatDateTimeYYYYMMDDHHmmss } = require('../../utility/dates');
const {
  convertCelsiusToFahrenheit,
  convertMetersPerSecondToMilesPerHour,
  convertMetersToFeet,
  convertMetersToMiles,
} = require('../../utility/conversion');
const { roundValue } = require('../../utility/numerical');

const upsertRides = async (fastify: FastifyInstance, riderId: RiderId, rides: StravaRide[], defaultBikeId: number) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    const ridesAdded = [];
    for (const ride of rides) {
      const existingRide = await fastify.pg.query('SELECT 1 FROM rides WHERE riderid = $1 AND stravaid = $2', [riderId, ride.id]);
      if (existingRide.rowCount === 0) {
        ride.gear_id = await convertGearIdToOCD(fastify, riderId, ride.gear_id, defaultBikeId);
        const rideImperial = convertToImperial(ride);

        try{
            const result = await fastify.pg.query(`
                INSERT INTO rides (
                    date,
                    distance,
                    speedavg,
                    speedmax,
                    cadence,
                    hravg,
                    hrmax,
                    title,
                    poweravg,
                    powermax,
                    bikeid,
                    stravaid,
                    comment,
                    elevationgain,
                    elapsedtime,
                    powernormalized,
                    trainer,
                    riderid
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
                RETURNING rideid
              `,  [
                    rideImperial.start_date_local,
                    rideImperial.distance,
                    rideImperial.average_speed,
                    rideImperial.max_speed,
                    rideImperial.average_cadence,
                    rideImperial.average_heartrate,
                    rideImperial.max_heartrate,
                    rideImperial.name,
                    rideImperial.average_watts,
                    rideImperial.max_watts,
                    rideImperial.gear_id,
                    rideImperial.id,
                    '',
                    rideImperial.total_elevation_gain,
                    rideImperial.moving_time,
                    rideImperial.weighted_average_watts,
                    rideImperial.type === 'VirtualRide' ? 1 : 0,
                    riderId
                  ]
              );
              if(result && result.rows && result.rows.length > 0){
                const newRideId = result.rows[0].rideid;
                rideImperial.rideid = newRideId;
                ridesAdded.push(rideImperial);
              }
        }
        catch(err){
            getFastifyLogger(fastify).error({ err }, 'Database error refreshing Strava token');
            return null;
        }
      }
    }
    return ridesAdded;
}



const processRideStreams = async (fastify: FastifyInstance, riderId: RiderId, rideid: number, stravaId: number, data: StravaRideStream) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    if(data){
        const filename = await writeActivityFileToBucket(fastify, riderId, rideid, stravaId, data);
        const streams = getSortedPropertyNames(data);
        try{
            await fastify.pg.query(`
                INSERT INTO rides_streams (
                    rideid,
                    stravaid,
                    filename,
                    streams
                )
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (rideid)
                DO UPDATE SET
                    stravaid = EXCLUDED.stravaid,
                    filename = EXCLUDED.filename,
                    streams = EXCLUDED.streams
                `,  [
                    rideid,
                    stravaId,
                    getFilenameFromPath(filename),
                    streams
                    ]
            );
        }
        catch(error){
            getFastifyLogger(fastify).error({ err: error }, 'Database error inserting ride stream information');
            throw new TypeError(`Database error in processRideStreams inserting new ride stream information: ${error}`);
        }
    }
    else{
        try{
            await fastify.pg.query(`
                INSERT INTO rides_streams (
                    rideid,
                    stravaid,
                    filename,
                    streams
                )
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (rideid)
                DO UPDATE SET
                    stravaid = CASE
                        WHEN rides_streams.filename = 'unable to obtain streams'
                            THEN EXCLUDED.stravaid
                        ELSE rides_streams.stravaid
                    END,
                    streams = CASE
                        WHEN rides_streams.filename = 'unable to obtain streams'
                            THEN EXCLUDED.streams
                        ELSE rides_streams.streams
                    END,
                    filename = CASE
                        WHEN rides_streams.filename = 'unable to obtain streams'
                            THEN EXCLUDED.filename
                        ELSE rides_streams.filename
                    END
                `,  [
                    rideid,
                    stravaId,
                    'unable to obtain streams',
                    ''
                    ]
            );
        }
        catch(error){
            getFastifyLogger(fastify).error({ err: error }, 'Database error inserting ride stream information');
            throw new TypeError(`Database error in processRideStreams inserting new ride stream information: ${error}`);
        }

    }
}



const getRidesLastMonth = async (fastify: FastifyInstance, riderId: RiderId) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides30days($1);
    `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesLastMonth for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRidesLastMonth with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getRidesHistory = async (fastify: FastifyInstance, riderId: RiderId, years: number[]) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!Array.isArray(years) || !years.every(Number.isInteger)) {
        throw new TypeError('Invalid parameter: years must be an array of integers.');
    }

    let query = `
    SELECT
      rideid,
      date,
      distance,
      speedavg,
      speedmax,
      cadence,
      hravg,
      hrmax,
      title,
      poweravg,
      powermax,
      bikeid,
      coalesce(bikename, 'no bike') as bikename,
      coalesce(stravaname, 'no bike') as stravaname,
      stravaid,
      comment,
      elevationgain,
      elapsedtime,
      powernormalized,
      intensityfactor,
      tss,
      matches,
      trainer,
      elevationloss,
      datenotime,
      device_name,
      fracdim,
      tags,
      calculated_weight_kg,
      cluster,
      hrzones,
      powerzones,
      cadencezones
    FROM
      get_rides_by_years($1, $2);
    `;
    const params = [riderId, years];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for get_rides_by_years for riderId ${riderId} years ${JSON.stringify(years)}`);//th

    } catch (error) {
        throw new Error(`Database error fetching get_rides_by_years with riderId ${riderId} years ${JSON.stringify(years)}: ${errorMessage(error)}`);//th
    }
}



const getRidesByDate = async (fastify: FastifyInstance, riderId: RiderId, date: string) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    const params = [riderId];

    if (date && dayjs(date, 'YYYY-MM-DD', true).isValid()) {
        params.push(date);
    }
    else{
        throw new TypeError("Invalid parameter: date must be provided");
    }

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_by_date($1, $2)
        `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesByDate for riderId ${riderId} date ${date}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRidesByDate with riderId ${riderId} date ${date}: ${errorMessage(error)}`);//th
    }
}



const getRidesByYearMonth = async (fastify: FastifyInstance, riderId: RiderId, year: number, month: number) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(year)) {
        throw new TypeError("Invalid parameter: year must be an integer");
    }

    if ( !isIntegerValue(month) || month <=0 || month > 12) {
        throw new TypeError("Invalid parameter: month must be an integer between 1 and 12");
    }

    const params = [riderId, year, month];

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_by_year_month($1, $2, $3)
        `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesByYearMonth with riderId ${riderId} year ${year} month ${month}`);//th
    } catch (error) {
        throw new Error(`Database error fetching getRidesByYearMonth with riderId ${riderId} year ${year} month ${month}: ${errorMessage(error)}`);//th
    }
}



const getRidesByYearMonthDayOfMonth = async (fastify: FastifyInstance, riderId: RiderId, year: number, month: number, dom: number) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(year)) {
        throw new TypeError("Invalid parameter: year must be an integer");
    }

    if ( !isIntegerValue(month) || month <=0 || month > 12) {
        throw new TypeError("Invalid parameter: month must be an integer between 1 and 12");
    }

    if ( !isIntegerValue(dom) || dom <=0 || dom > 31) {
        throw new TypeError("Invalid parameter: day of month (dom) must be an integer between 1 and 31");
    }

    const params = [riderId, year, month, dom];

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_by_year_month_day($1, $2, $3, $4)
        `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesByYearMonthDayOfMonth with riderId ${riderId} year ${year} month ${month} dom ${dom}`);
    } catch (error) {
        throw new Error(`Database error fetching get_rides_by_year_month_day with riderId ${riderId} year ${year} month ${month} dom ${dom}: ${errorMessage(error)}`);
    }
}



const getRidesByYearDOW = async (fastify: FastifyInstance, riderId: RiderId, year: number, dow: number) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(year)) {
        throw new TypeError("Invalid parameter: year must be an integer");
    }

    if ( !isIntegerValue(dow) || dow <0 || dow > 7) {
        throw new TypeError("Invalid parameter: dow must be an integer between 0 (Sunday) and 6 (Saturday), or 7 for All");
    }

    const params = [riderId, year, dow];

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_by_year_dow($1, $2, $3)
        `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesByYearDOW with riderId ${riderId} year ${year} dow ${dow}`);//th
    } catch (error) {
        throw new Error(`Database error fetching getRidesByYearDOW with riderId ${riderId} year ${year} dow ${dow}: ${errorMessage(error)}`);//th
    }
}



const getRidesByDOMMonth = async (fastify: FastifyInstance, riderId: RiderId, dom: number, month: number) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(dom) || dom <0 || dom > 31) {
        throw new TypeError("Invalid parameter: dom (day of month) must be an integer between 1 and 31");
    }

    if ( !isIntegerValue(month) || month < 0 || month > 12) {
        throw new TypeError("Invalid parameter: month must be an integer between 1 and 12");
    }

    const params = [riderId, dom, month];

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_by_dom_month($1, $2, $3)
        `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesByDOMMonth with riderId ${riderId} dom ${dom} month ${month}`);//th
    } catch (error) {
        throw new Error(`Database error fetching getRidesByDOMMonth with riderId ${riderId} dom ${dom} month ${month}: ${errorMessage(error)}`);//th
    }
}



const getRidesByDateRange = async (fastify: FastifyInstance, riderId: RiderId, startDate: string, endDate: string) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isValidDate(startDate) ) {
        throw new TypeError("Invalid parameter: startDate must be a valid date");
    }

    if ( !isValidDate(endDate) ) {
        throw new TypeError("Invalid parameter: endDate must be a valid date");
    }

    const params = [riderId, startDate, endDate];

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_by_date_range($1, $2, $3)
        `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesByDateRange with riderId ${riderId} startDate ${startDate} endDate ${endDate}`);//th
    } catch (error) {
        throw new Error(`Database error fetching getRidesByDateRange with riderId ${riderId} startDate ${startDate} endDate ${endDate}: ${errorMessage(error)}`);//th
    }
}



const getRidesByYearTrainer = async (fastify: FastifyInstance, riderId: RiderId, year: number, trainer: boolean) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(year)) {
        throw new TypeError("Invalid parameter: year must be an integer");
    }

    if ( typeof(trainer) !== 'boolean') {
        throw new TypeError("Invalid parameter: trainer must be a boolean");
    }

    const params = [riderId, year, trainer];

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_by_year_trainer($1, $2, $3)
        `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesByYearTrainer with riderId ${riderId} year ${year} trainer ${trainer}`);//th
    } catch (error) {
        throw new Error(`Database error fetching getRidesByYearTrainer with riderId ${riderId} year ${year} trainer ${trainer}: ${errorMessage(error)}`);//th
    }
}



const getRideById = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    const params = [riderId, rideid];

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_by_rideid($1, $2);
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows) && rows.length > 0){
            return rows[0];
        }
        return {};

    } catch (error) {
        throw new Error(`Database error fetching getRideById with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getRideByIdQuery = () =>{
    const query = `
    SELECT
        rideid,
        date,
        distance,
        speedavg,
        speedmax,
        cadence,
        hravg,
        hrmax,
        title,
        poweravg,
        powermax,
        bikeid,
        coalesce(bikename, 'no bike') as bikename,
        coalesce(stravaname, 'no bike') as stravaname,
        stravaid,
        comment,
        elevationgain,
        elapsedtime,
        powernormalized,
        intensityfactor,
        tss,
        matches,
        trainer,
        elevationloss,
        datenotime,
        device_name,
        fracdim,
        tags,
        calculated_weight_kg,
        cluster,
        hrzones,
        powerzones,
        cadencezones
    FROM
        get_rides_by_rideid($1, $2);
    `;
    return query;
}



const getRidesSearch = async (fastify: FastifyInstance, riderId: RiderId, filterParams: unknown[]) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!Array.isArray(filterParams)) {
        throw new TypeError('Invalid parameter: filterParams must be an array of values or nulls.');
    }

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_search(
                $1, $2, $3, $4, $5, $6, $7,
                $8, $9, $10, $11, $12, $13,
                $14, $15, $16, $17, $18
            );
        `;
    const params = [riderId, ...filterParams];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for get_rides_search for riderId ${riderId} filterParams ${JSON.stringify(filterParams)}`);

    } catch (error) {
        throw new Error(`Database error fetching get_rides_search with riderId ${riderId} filterParams ${JSON.stringify(filterParams)}: ${errorMessage(error)}`);
    }
}



const getStravaIdForRideId = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    let query = `
        SELECT
            stravaid
        FROM
            rides
        WHERE
            riderid = $1
            and rideid = $2;
    `;
    const params = [riderId, rideid];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows[0].stravaid;
        }
        throw new Error(`Invalid data for getStravaIdForRideId for riderId ${riderId} rideid ${rideid}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getStravaIdForRideId with riderId ${riderId} rideid ${rideid}: ${errorMessage(error)}`);//th
    }
}



const getRideIdForMostRecentMissingStreams = async (fastify: FastifyInstance, riderId: RiderId) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            a.rideid
        FROM
            rides a left outer join rides_streams b
            on a.rideid = b.rideid
        WHERE
            a.riderid = $1
            and a.stravaid > 0
            and b.rideid is null
        ORDER BY
            a.date desc
        limit 20;
    `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRideIdForMostRecentMissingStreams for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRideIdForMostRecentMissingStreams with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getRideIdForMostRecentRides = async (fastify: FastifyInstance, riderId: RiderId) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            rideid,
            date,
            EXTRACT(YEAR FROM date) AS year
        FROM rides
        WHERE
            riderid = $1
            AND insertDttm >= NOW() - INTERVAL '2 hours'
        ORDER BY
            insertDttm;
    `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRideIdForMostRecentRides for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRideIdForMostRecentRides with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getLookback = async (fastify: FastifyInstance, riderId: RiderId) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    const params = [riderId]; // Array to store query parameters (starting with riderId)

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg,
            cluster,
            category,
            hrzones,
            powerzones,
            cadencezones
        FROM
            get_rides_lookback_this_day($1)
        ORDER BY
            date asc;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getLookback for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getLookback with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const updateRide = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string, updates: RideUpdates) =>{

    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( typeof(updates) !== 'object') {
        throw new TypeError("Invalid parameter: updates must be an objectr");
    }

    // Define allowed fields for update
    const allowedFields = [
        'date', 'distance', 'speedavg', 'speedmax', 'cadence', 'hravg', 'hrmax',
        'title', 'poweravg', 'powermax', 'bikeid', 'stravaid', 'comment',
        'elevationgain', 'elevationloss', 'elapsedtime', 'powernormalized', 'trainer',
        'tss', 'intensityfactor'
    ];

    // Filter out invalid fields
    const sanitizedUpdates: Record<string, unknown> = {};
    for (const key of Object.keys(updates)) {
        if (allowedFields.includes(key)) {
            sanitizedUpdates[key] = updates[key];
        }
    }

    // Check if there are no valid fields to update
    if (Object.keys(sanitizedUpdates).length === 0) {
        throw new TypeError("No updates exist to be made.");
    }

    // Input validation
    if (sanitizedUpdates.date) {
        const parsedDate = DateTime.fromFormat(String(sanitizedUpdates.date), 'yyyy-MM-dd HH:mm:ss');
        if (!parsedDate.isValid) {
            throw new TypeError("Invalid date format (expected YYYY-MM-DD HH:mm:ss)");
        }
        sanitizedUpdates.date = parsedDate.toISO(); // Convert to ISO format
    }

    if (sanitizedUpdates.elapsedTime) {
        try {
            const convertElapsedTime = (timeString: string) => {
                const [hours, minutes, seconds] = timeString.split(':').map(Number);
                return hours * 3600 + minutes * 60 + seconds;
            };
            sanitizedUpdates.elapsedTime = convertElapsedTime(String(sanitizedUpdates.elapsedTime));
        } catch (error) {
            throw new TypeError("Invalid elapsedTime format (expected hh:mm:ss)");
        }
    }

    // Sanitize string fields to protect against XSS
    if (sanitizedUpdates.title) sanitizedUpdates.title = xss(sanitizedUpdates.title);
    if (sanitizedUpdates.comment) sanitizedUpdates.comment = xss(sanitizedUpdates.comment);

    // SQL update query
    const setClause = Object.keys(sanitizedUpdates)
        .map((key, index) => `${key.toLowerCase()} = $${index + 1}`)
        .join(', ');

    const query = `
        UPDATE rides
        SET ${setClause}
        WHERE rideid = $${Object.keys(sanitizedUpdates).length + 1} AND riderid = $${Object.keys(sanitizedUpdates).length + 2}
        RETURNING *;`;

    try {
        const values = [...Object.values(sanitizedUpdates), rideid, riderId];
        const result = await fastify.pg.query(query, values);
        if( result.rows.length > 0){
            return result.rows[0];
        }
    } catch (error) {
        throw new Error(`Database error running updateRide for riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getRideMetricsById = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    let query = `
        SELECT
            metric,
            period,
            metric_value,
            starttime
        FROM
            get_ride_metric_detail($1,$2)
        ORDER BY
            metric;
    `;
    const params = [riderId, rideid];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRideMetrricsById for riderId ${riderId} rideid ${rideid}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRideMetrricsById with riderId ${riderId} rideid ${rideid}: ${errorMessage(error)}`);//th
    }
}



const getRideHRR = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    let query = `
        Select
            a.startindex,
            a.endindex,
            idxpeakpower,
            idxhrpeak,
            idxstoppedaling,
            peakpower,
            hrpeak,
            hrr60,
            hrr120,
            tau
        from
            rides_recovery_metrics a inner join rides b
            on a.rideid = b.rideid
            and b.riderid = $1
        where
            a.rideid = $2
        order by
            a.startindex;
    `;
    const params = [riderId, rideid];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for rides_recovery_metrics for riderId ${riderId} rideid ${rideid}`);

    } catch (error) {
        throw new Error(`Database error fetching rides_recovery_metrics with riderId ${riderId} rideid ${rideid}: ${errorMessage(error)}`);
    }
}



const getRideMatchesById = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    let query = `
        SELECT
            type,
            period,
            targetpower,
            actualperiod,
            maxaveragepower,
            averagepower,
            peakpower,
            averageheartrate,
            starttime
        FROM
            get_ride_matches($1, $2);
    `;
    const params = [riderId, rideid];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRideMatchesById for riderId ${riderId} rideid ${rideid}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRideMatchesById with riderId ${riderId} rideid ${rideid}: ${errorMessage(error)}`);//th
    }
}



const getRiderPowerCurve = async (fastify: FastifyInstance, riderId: RiderId) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            a.duration_seconds,
            a.max_power_watts,
            a.max_power_wkg,
            a.period,
            a.rideid,
            b.date,
            b.stravaid,
            b.title
        FROM
            power_curve a inner join rides b
            on a.rideid = b.rideid
        WHERE
            a.riderid = $1
        ORDER BY
            a.duration_seconds;
    `;

    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRiderPowerCurve for riderId ${riderId}`);

    } catch (error) {
        throw new Error(`Database error fetching getRiderPowerCurve with riderId ${riderId}: ${errorMessage(error)}`);
    }
}



const getRideMetricsBinaryDetail = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isInteger(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    const params = [riderId, rideid];

    let query = `
        SELECT
            a.watts,
            a.heartrate,
            a.cadence,
            a.velocity_smooth,
            a.altitude,
            a.distance,
            a.temperature,
            a.location,
            a.time
        FROM
        	ride_metrics_binary a inner join rides b
            on a.rideid = b.rideid
        	and b.riderid = $1
        WHERE
            a.rideid =$2;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows) && rows.length > 0){
            return {
                watts: decompressIntBuffer(rows[0].watts, Uint16Array),
                heartrate: decompressIntBuffer(rows[0].heartrate, Uint16Array),
                cadence: decompressIntBuffer(rows[0].cadence, Uint16Array),
                velocity_smooth: decompressFloatBuffer(rows[0].velocity_smooth, Float32Array),
                altitude: decompressIntBuffer(rows[0].altitude, Uint16Array),
                distance: decompressFloatBuffer(rows[0].distance, Float32Array),
                temperature: decompressIntBuffer(rows[0].temperature, Uint16Array),
                location: (() => {
                    const floatArray = decompressFloatBuffer(rows[0].location, Float32Array);
                    const locations = [];
                    for (let i = 0; i < floatArray.length; i += 2) {
                        locations.push([floatArray[i], floatArray[i + 1]]);
                    }
                    return locations;
                })()
            };
        }
        return {};

    } catch (error) {
        throw new Error(`Database error fetching getRideMetricsBinaryDetail with riderId ${riderId} rideid ${rideid}: ${errorMessage(error)}`);//th
    }
}



const getRideLocationBinaryDetail = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isInteger(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    const params = [riderId, rideid];

    let query = `
        SELECT
            a.location
        FROM
        	ride_metrics_binary a inner join rides b
            on a.rideid = b.rideid
        	and b.riderid = $1
        WHERE
            a.rideid =$2;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows) && rows.length > 0){
            return {
                location: (() => {
                    const floatArray = decompressFloatBuffer(rows[0].location, Float32Array);
                    const locations = [];
                    for (let i = 0; i < floatArray.length; i += 2) {
                        locations.push([floatArray[i], floatArray[i + 1]]);
                    }
                    return locations;
                })()
            };
        }
        return {};

    } catch (error) {
        throw new Error(`Database error fetching getRideLocationBinaryDetail with riderId ${riderId} rideid ${rideid}: ${errorMessage(error)}`);//th
    }
}



const rideDetailData = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) => {
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(rideid)){
      throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    // 1. Get the ride data
    let query = `
        SELECT
            a.date AS start_datetime,
            b.watts,
            b.heartrate,
            b.cadence,
            b.velocity_smooth,
            b.altitude,
            b.distance,
            b.temperature,
            b.location,
            b.time
        FROM
            rides a
            LEFT JOIN ride_metrics_binary b ON a.rideid = b.rideid
        WHERE
            a.riderid = $1 AND a.rideid = $2;
    `;

    const params = [riderId, rideid];
    const { rows } = await fastify.pg.query(query, params);

    if(!Array.isArray(rows) || rows.length === 0){
        return 0;[]
    }

    const ride = rows[0] as Record<string, unknown>;
    const startTime = new Date(String(ride.start_datetime));

    // Decompress all binary fields
    const wattsArray = decompressIntBuffer(ride.watts);
    const heartrateArray = decompressIntBuffer(ride.heartrate);
    const cadenceArray = decompressIntBuffer(ride.cadence);
    const velocityArray = decompressFloatBuffer(ride.velocity_smooth);
    const altitudeArray = decompressIntBuffer(ride.altitude);
    const distanceArray = decompressFloatBuffer(ride.distance);
    const temperatureArray = decompressIntBuffer(ride.temperature);
    const timeArray = decompressIntBuffer(ride.time);

    // Determine the length based on the longest array
    const maxLength = Math.max(
        wattsArray.length,
        heartrateArray.length,
        cadenceArray.length,
        velocityArray.length,
        altitudeArray.length,
        distanceArray.length,
        temperatureArray.length,
        timeArray.length,
    );

    const csvData = [];
    for (let i = 0; i < maxLength; i++) {
        const timestamp = new Date(startTime.getTime() + (timeArray[i]) * 1000);
        csvData.push({
            index: i + 1,
            time: formatDateTimeYYYYMMDDHHmmss(timestamp),
            watts: wattsArray[i] ?? 0,
            heartrate: heartrateArray[i] ?? 0,
            cadence: cadenceArray[i] ?? 0,
            velocity_smooth: roundValue(convertMetersPerSecondToMilesPerHour(velocityArray[i] ?? 0),4) ,
            altitude: roundValue(convertMetersToFeet(altitudeArray[i] ?? 0),0),
            distance: roundValue(convertMetersToMiles(distanceArray[i] ?? 0),4),
            temperature: roundValue(convertCelsiusToFahrenheit(temperatureArray[i] ?? 0),1),
            elapsed_seconds: timeArray[i] ?? 0,
        });
    }
    return csvData
}



const getRidesWithSimilarRoutes = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg
        FROM
            get_similar_ride_routes($1, $2);
    `;
    const params = [riderId, rideid];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesWithSimilarRoutes for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRidesWithSimilarRoutes with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getRidesWithSimilarEfforts = async (fastify: FastifyInstance, riderId: RiderId, rideid: number | string) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    let query = `
        SELECT
            rideid,
            date,
            distance,
            speedavg,
            speedmax,
            cadence,
            hravg,
            hrmax,
            title,
            poweravg,
            powermax,
            bikeid,
            coalesce(bikename, 'no bike') as bikename,
            coalesce(stravaname, 'no bike') as stravaname,
            stravaid,
            comment,
            elevationgain,
            elapsedtime,
            powernormalized,
            intensityfactor,
            tss,
            matches,
            trainer,
            elevationloss,
            datenotime,
            device_name,
            fracdim,
            tags,
            calculated_weight_kg
        FROM
            get_similar_ride_efforts($1, $2);
    `;
    const params = [riderId, rideid];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesWithSimilarRoutes for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRidesWithSimilarRoutes with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

module.exports = {
    upsertRides,
    processRideStreams,
    getRidesLastMonth,
    getRidesHistory,
    getRidesByDate,
    getRidesByYearMonth,
    getRidesByYearMonthDayOfMonth,
    getRidesByYearDOW,
    getRidesByDOMMonth,
    getRidesByDateRange,
    getRidesByYearTrainer,
    getRideById,
    getRideByIdQuery,
    getRidesSearch,
    getStravaIdForRideId,
    getRideIdForMostRecentMissingStreams,
    getRideIdForMostRecentRides,
    getLookback,
    updateRide,
    getRideMetricsById,
    getRideHRR,
    getRideMatchesById,
    getRiderPowerCurve,
    getRideMetricsBinaryDetail,
    getRideLocationBinaryDetail,
    rideDetailData,
    getRidesWithSimilarRoutes,
    getRidesWithSimilarEfforts,
};
