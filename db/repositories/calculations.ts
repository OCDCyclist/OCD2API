import type { FastifyInstance } from 'fastify';
const { getFastifyLogger } = require('../../logging/logger');

type RiderId = string | number;
type RideIdRow = { rideid: number };
type WattsRow = { watts: Buffer };
type WeightRow = { getriderweight: number };
type BestPower = Record<number, number>;
type BestPowerAggregate = Record<number, { watts: number; wattsPerKg: number; rideid: number; weightInKg: number }>;

const zlib = require('zlib');
const { isRiderId, isIntegerValue, isFastify, POWER_CURVE_INTERVALS } = require('../../utility/general');
const { nSecondAverageMax, RollingAverageType } = require('../../utility/metrics');
const { roundValue } = require('../../utility/numerical');
const { decompressIntBuffer, decompressFloatBuffer } = require('../../utility/compression');
const { formatDateTimeYYYYMMDDHHmmss } = require('../../utility/dates');
const { calculateRideBoundingBox } = require('../../processing/calculateRideBoundingBox');
const { calculateRideFractalDimension } = require('../../processing/calculateRideFractalDimension');
const {
  getRideMetricsBinaryDetail,
  getRideLocationBinaryDetail,
} = require('../repository')('rides');

const calculatePowerCurve = async (fastify: FastifyInstance, riderId: RiderId, rideid: number) => {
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
            b.watts
        FROM
            rides a left outer join ride_metrics_binary b
            on a.rideid = b.rideid
        WHERE
            a.riderid = $1
            and a.rideid = $2;`;

    const params = [riderId, rideid];
    const { rows } = await fastify.pg.query(query, params);

    if(!Array.isArray(rows) || rows.length === 0){
        return 0;
    }

    let updatesMade = 0;
    try{
        const compressedBuffer = rows[0]?.watts; // Buffer from PostgreSQL
        if( !Buffer.isBuffer(compressedBuffer)){
            return 0;
        }
        const decompressedData = zlib.inflateSync(compressedBuffer); // Decompress
        const decompressedUint8Array = new Uint8Array(decompressedData); // Convert to Uint8Array

        // Convert to Uint16Array (Ensure proper alignment)
        if (decompressedUint8Array.length % 2 !== 0) {
            throw new Error('Decompressed byte length is not a multiple of 2');
        }

        const wattsArray = new Uint16Array(decompressedUint8Array.buffer);

        // Define commonly used time intervals (seconds)
        // 2. Calculate best power for each duration
        const bestPower: BestPower = {};
        for (const duration of POWER_CURVE_INTERVALS) {
            if (duration <= wattsArray.length) {
                const { metric_value } = nSecondAverageMax(wattsArray, duration, 0, RollingAverageType.MAX);
                bestPower[duration] = metric_value;
            } else {
                bestPower[duration] = 0;
            }
        }

        // 3. Store computed power curve in ride_metrics_binary
        const powerCurveBuffer = Buffer.from(JSON.stringify(bestPower));
        await fastify.pg.query(`
            UPDATE
                ride_metrics_binary
            SET
                power_curve = $1
            WHERE
                rideid = $2
            `,
          [powerCurveBuffer, rideid]
        );

        // 4. Retrieve the rider's weight
        const getriderWeightLbs =  await fastify.pg.query<WeightRow>(`
            SELECT
                getriderWeight
            FROM
                getRiderWeight($1, null, $2);
            `,
          [riderId, rideid]
        );

        const weightInKg = getriderWeightLbs?.rows &&  getriderWeightLbs.rows.length > 0 ? 0.45359237 * getriderWeightLbs.rows[0].getriderweight : 150 * 0.45359237;

        // 5. Update overall power curve if new values exceed existing records
        for (const [duration, power] of Object.entries(bestPower)) {
            const wattsPerKg = power / weightInKg;

            const existing = await fastify.pg.query<{ max_power_watts: number }>(`
                SELECT
                    max_power_watts
                FROM
                    power_curve
                WHERE
                    riderid = $1
                    AND duration_seconds = $2
                    AND period = $3
                `,
              [riderId, duration, 'overall']
            );

            if (existing.rowCount === 0 || power > existing.rows[0].max_power_watts) {
                if( power > 0){
                    // Only update if power is greater than 0
                    await fastify.pg.query(`
                        INSERT INTO
                            power_curve (riderid, duration_seconds, max_power_watts, max_power_wkg, period, rideid)
                        VALUES ($1, $2, $3, $4, $5, $6)
                        ON CONFLICT (riderid, duration_seconds, period)
                        DO UPDATE SET max_power_watts = EXCLUDED.max_power_watts,
                            max_power_wkg = EXCLUDED.max_power_wkg,
                            rideid = EXCLUDED.rideid,
                            insertdttm = NOW()`,
                        [riderId, duration, power, wattsPerKg, 'overall', rideid]
                        );
                        updatesMade++;
                }
            }
        }
        return updatesMade
    }
    catch(err){
        getFastifyLogger(fastify).error({ err }, 'Error calculating power curve');
        return updatesMade
    }
}


const calculateRideBoundingBoxForRideId = async (fastify: FastifyInstance, riderId: RiderId, rideid: number) => {
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(rideid)){
      throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    // 1. Get the ride location data
    const result = await getRideLocationBinaryDetail(fastify, riderId, rideid);

    // 2. Calculate the bounding box
    const boundingBox = calculateRideBoundingBox(result.location);
    if( boundingBox.minlatitude === 0 && boundingBox.minlongitude === 0 && boundingBox.maxlatitude === 0 && boundingBox.maxlongitude === 0){
        return 0;
    }

    // 3. Upsert the bounding box data intp the rides_boundingbox table.
    let updatesMade = 0;
    try{
        const query = `
            INSERT INTO public.rides_boundingbox (
                rideid, minlatitude, minlongitude, maxlatitude, maxlongitude, centerlatitude, centerlongitude
            ) VALUES ($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT (rideid)
            DO UPDATE SET
                minlatitude = EXCLUDED.minlatitude,
                minlongitude = EXCLUDED.minlongitude,
                maxlatitude = EXCLUDED.maxlatitude,
                maxlongitude = EXCLUDED.maxlongitude,
                centerlatitude = EXCLUDED.centerlatitude,
                centerlongitude = EXCLUDED.centerlongitude;
        `;
        const params = [
            rideid,
            boundingBox.minlatitude,
            boundingBox.minlongitude,
            boundingBox.maxlatitude,
            boundingBox.maxlongitude,
            boundingBox.centerlatitude,
            boundingBox.centerlongitude
        ];
        await fastify.pg.query(query, params);
        updatesMade++;
    }
    catch(err){
        getFastifyLogger(fastify).error({ err }, 'Error calculating ride bounding box');
        return updatesMade;
    }
}


const calculatFractalDimensionForRideId = async (fastify: FastifyInstance, riderId: RiderId, rideid: number) => {
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(rideid)){
      throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    // 1. Get the ride location data
    const result = await getRideLocationBinaryDetail(fastify, riderId, rideid);

    // 2. Calculate the fractal dimension
    const fractalDimension = roundValue(calculateRideFractalDimension(result.location), 4);

    // 3. Update the fractal dimension field in the rides table.
    let updatesMade = 0;
    try{
        const query = `
            UPDATE
                rides
            SET
                fracDim = $3
            WHERE
                riderid = $1
                AND rideid = $2;
        `;
        const params = [
            riderId,
            rideid,
            fractalDimension
        ];
        await fastify.pg.query(query, params);
        updatesMade++;
    }
    catch(err){
        getFastifyLogger(fastify).error({ err }, 'Error calculating fractal dimension');
        return updatesMade;
    }
}


const refreshPowerCurveForYear = async (fastify: FastifyInstance, riderId: RiderId, year: number) => {
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(year)){
      throw new TypeError("Invalid parameter: year must be a valid year");
    }

    let query = `
        SELECT
            rideid
        FROM
            rides
        WHERE
            riderid = $1
            and EXTRACT(YEAR FROM date) = $2
        ORDER BY
            date;
        `;

    const params = [riderId, year];
    const { rows } = await fastify.pg.query<RideIdRow>(query, params);

    if(!Array.isArray(rows) || rows.length === 0){
        throw new Error(`No power data found for riderid: ${riderId} year: ${year}`);
    }
    let updatesMade = 0;
    for( let i = 0; i < rows.length; i++){
        await calculatePowerCurve(fastify, riderId, rows[i].rideid);
        updatesMade++;
    }
    return updatesMade;
}

const calculateRideBoundingBoxForYear = async (fastify: FastifyInstance, riderId: RiderId, year: number) => {
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(year)){
      throw new TypeError("Invalid parameter: year must be a valid year");
    }

    let query = `
        SELECT
            a.rideid
        FROM
            rides a left outer join rides_boundingbox b
            on a.rideid = b.rideid
        WHERE
            riderid = $1
            and EXTRACT(YEAR FROM date) = $2
            and b.rideid is null
        ORDER BY
            a.rideid;
        `;

    const params = [riderId, year];
    const { rows } = await fastify.pg.query<RideIdRow>(query, params);

    if(!Array.isArray(rows) || rows.length === 0){
        throw new Error(`No rides with missing bounding box data were found for riderid: ${riderId} year: ${year}`);
    }
    let updatesMade = 0;
    for( let i = 0; i < rows.length; i++){
        await calculateRideBoundingBoxForRideId(fastify, riderId, rows[i].rideid);
        updatesMade++;
    }
    return updatesMade;
}

const calculateRideFractalDimensionForYear = async (fastify: FastifyInstance, riderId: RiderId, year: number) => {
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(year)){
      throw new TypeError("Invalid parameter: year must be a valid year");
    }

    let query = `
        SELECT
            rideid
        FROM
            rides
        WHERE
            riderid = $1
            and EXTRACT(YEAR FROM date) = $2
            and (fracDim = 0.0 or fracDim is null)
        ORDER BY
            rideid;
     `;

    const params = [riderId, year];
    const { rows } = await fastify.pg.query<RideIdRow>(query, params);

    if(!Array.isArray(rows) || rows.length === 0){
        throw new Error(`No rides with missing fractal dimension were found for riderid: ${riderId} year: ${year}`);
    }
    let updatesMade = 0;
    for( let i = 0; i < rows.length; i++){
        await calculatFractalDimensionForRideId(fastify, riderId, rows[i].rideid);
        updatesMade++;
    }
    return updatesMade;
}

const calculatePowerCurveMultiple = async (fastify: FastifyInstance, riderId: RiderId, rideids: number[], periodName: string) => {
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if (!isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!Array.isArray(rideids) || rideids.length === 0 || !rideids.every(isIntegerValue)) {
        throw new TypeError("Invalid parameter: rideids must be an array of integers");
    }

    if (typeof periodName !== "string" || periodName.trim() === "") {
        throw new TypeError("Invalid parameter: periodName must be a non-empty string");
    }

    let overallBestPower: BestPowerAggregate = {};

    // Process each ride and compute its power curve
    for (const rideid of rideids) {
        const query = `
            SELECT
                b.watts
            FROM
                rides a LEFT OUTER JOIN ride_metrics_binary b
                ON a.rideid = b.rideid
            WHERE
                a.riderid = $1 AND a.rideid = $2;
        `;

        const { rows } = await fastify.pg.query(query, [riderId, rideid]);

        if (!Array.isArray(rows) || rows.length === 0) {
            continue;
        }

        try {
            const compressedBuffer = rows[0]?.watts;
            if (!Buffer.isBuffer(compressedBuffer)) {
                continue;
            }

            const decompressedData = zlib.inflateSync(compressedBuffer);
            const decompressedUint8Array = new Uint8Array(decompressedData);

            if (decompressedUint8Array.length % 2 !== 0) {
                throw new Error("Decompressed byte length is not a multiple of 2");
            }

            const wattsArray = new Uint16Array(decompressedUint8Array.buffer);

            const bestPower: BestPower = {};
            for (const duration of POWER_CURVE_INTERVALS) {
                if (duration <= wattsArray.length) {
                    const { metric_value } = nSecondAverageMax(wattsArray, duration, 0, RollingAverageType.MAX);
                    bestPower[duration] = metric_value;
                } else {
                    bestPower[duration] = 0;
                }
            }

            // Retrieve rider's weight for this ride
            const weightQuery = `
                SELECT getriderWeight FROM getRiderWeight($1, NULL, $2);
            `;
            const weightResult = await fastify.pg.query<WeightRow>(weightQuery, [riderId, rideid]);
            const weightInKg = weightResult?.rows?.length > 0
                ? 0.45359237 * weightResult.rows[0].getriderweight
                : 150 * 0.45359237;

            // Update overall power curve with best values found
            for (const duration of POWER_CURVE_INTERVALS) {
                const power = bestPower[duration] || 0;
                if (power > (overallBestPower[duration]?.watts || 0)) {
                    overallBestPower[duration] = {
                        watts: power,
                        wattsPerKg: power / weightInKg,
                        rideid,
                        weightInKg
                    };
                }
            }
        } catch (err) {
            getFastifyLogger(fastify).error({ err, rideid }, 'Error processing ride');
        }
    }

    // Update the power_curve table with the best power values
    let updatesMade = 0;
    for (const [duration, powerData] of Object.entries(overallBestPower)) {
        const { watts, wattsPerKg, rideid } = powerData;

        const existing = await fastify.pg.query<{ max_power_watts: number }>(
            `
            SELECT max_power_watts FROM power_curve
            WHERE riderid = $1 AND duration_seconds = $2 AND period = $3
            `,
            [riderId, duration, periodName]
        );

        if (existing.rowCount === 0 || watts > existing.rows[0].max_power_watts) {
            if (watts > 0) {
                await fastify.pg.query(
                    `
                    INSERT INTO power_curve (riderid, duration_seconds, max_power_watts, max_power_wkg, period, rideid)
                    VALUES ($1, $2, $3, $4, $5, $6)
                    ON CONFLICT (riderid, duration_seconds, period)
                    DO UPDATE SET
                        max_power_watts = EXCLUDED.max_power_watts,
                        max_power_wkg = EXCLUDED.max_power_wkg,
                        rideid = EXCLUDED.rideid,
                        insertdttm = NOW()
                    `,
                    [riderId, duration, watts, wattsPerKg, periodName, rideid]
                );
                updatesMade++;
            }
        }
    }
    return updatesMade;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? errorMessage(error) : String(error);
}

module.exports = {
    calculatePowerCurve,
    refreshPowerCurveForYear,
    calculatePowerCurveMultiple,
    calculateRideBoundingBoxForRideId,
    calculatFractalDimensionForRideId,
    calculateRideBoundingBoxForYear,
    calculateRideFractalDimensionForYear,
};
