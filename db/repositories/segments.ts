import type { FastifyInstance } from 'fastify';
const { getFastifyLogger } = require('../../logging/logger');

type StravaTokens = { accesstoken: string };
type StravaSegment = Record<string, unknown> & {
  id: number;
  starred?: boolean;
  name?: string;
};
type StravaSegmentEffort = Record<string, unknown> & {
  id: number;
  segment: StravaSegment & { id: number };
};
type StravaRideDetail = Record<string, unknown> & {
  segment_efforts?: StravaSegmentEffort[];
};

const { isRiderId, isIntegerValue, isSegmentId, isFastify, isEmpty } = require('../../utility/general');
const { getStravaSegmentById } = require('../stravaRideData');
const {
    convertSegmentToImperial,
    convertSegmentEffortToImperial,
    convertSegmentToUpdateCount,
    allValuesDefined,
} = require('../../utility/strava');

const getFirstSegmentEffortDate = async (fastify: FastifyInstance, riderId: string | number, segmentId: number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if( !isSegmentId(segmentId)){
        throw new TypeError("Invalid parameter: segmentId must be an integer");
    }

    let query = `Select min(start_date) as earliestdate from segmentsstravaefforts where riderid = $1 and segmentid = $2;`;
    const params = [riderId, segmentId];

    try {
        // This will automatically release the one-time-use connection.
        const { rows } = await fastify.pg.query(query, params);

        if (rows.length === 0) {
            return null;
        }

        return rows[0].earliestdate || null;
    } catch (error) {
        throw new Error(`Database error fetching getFirstSegmentEffortDate with riderId ${riderId} segmentId ${segmentId}: ${errorMessage(error)}`);//th
    }
}



const getStarredSegments = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            id,
            name,
            distance,
            average_grade,
            maximum_grade,
            elevation_high,
            elevation_low,
            climb_category,
            total_elevation_gain,
            effort_count,
            total_effort_count,
            athlete_count,
            total_elevation_loss,
            starred_date,
            pr_time,
            pr_date,
            tags
        FROM get_segmentsstrava_data_withtags($1)
    `;
    const params = [riderId];

    try {
        // This will automatically release the one-time-use connection.
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getStarredSegments for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getStarredSegments with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const upsertStarredSegment = async (fastify: FastifyInstance, riderId: string | number, segment: StravaSegment) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (isEmpty(segment) || 'id' in segment === false) {
        throw new TypeError("Invalid parameter: segment object with id must exist");
    }

    try{
        const existingStarredSegment = await fastify.pg.query('SELECT 1 FROM segmentsstrava WHERE riderid = $1 AND id = $2', [riderId, segment.id]);
        if (existingStarredSegment.rowCount === 0) {
            const segmentImperial = convertSegmentToImperial(segment);

            await fastify.pg.query(`
                INSERT INTO segmentsstrava (
                    riderid,
                    id,
                    name,
                    distance,
                    average_grade,
                    maximum_grade,
                    elevation_high,
                    elevation_low,
                    start_latitude,
                    start_longitude,
                    end_latitude,
                    end_longitude,
                    climb_category
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
                `,  [
                    riderId,
                    segmentImperial.id,
                    segmentImperial.name,
                    segmentImperial.distance,
                    segmentImperial.average_grade,
                    segmentImperial.maximum_grade,
                    segmentImperial.elevation_high,
                    segmentImperial.elevation_low,
                    segmentImperial.start_latitude,
                    segmentImperial.start_longitude,
                    segmentImperial.end_latitude,
                    segmentImperial.end_longitude,
                    segmentImperial.climb_category
                    ]
            );
        }
    }
    catch(error){
        getFastifyLogger(fastify).error({ err: error }, 'Database error inserting starred segment');
        throw new TypeError(`Database error in upsertStarredSegment inserting new segmentsstrava: ${error}`);
    }
}



const upsertStarredSegmentEffort = async(fastify: FastifyInstance, riderId: string | number, segmentEffort: StravaSegmentEffort) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (isEmpty(segmentEffort) || 'id' in segmentEffort === false) { return false; }

    try{
        const existingSegmentEffort = await fastify.pg.query('SELECT 1 FROM segmentsstravaefforts WHERE riderid = $1 AND segmentid = $2 AND effortid = $3', [riderId, segmentEffort.segment.id, segmentEffort.id]);
        if (existingSegmentEffort.rowCount === 0) {
            const segmentEffortImperial = convertSegmentEffortToImperial(segmentEffort);
            await fastify.pg.query(`
                INSERT INTO segmentsstravaefforts (
                    riderid,
                    segmentid,
                    effortid,
                    stravaid,
                    elapsed_time,
                    moving_time,
                    start_date,
                    distance,
                    start_index,
                    end_index,
                    average_cadence,
                    average_watts,
                    average_heartrate,
                    max_heartrate
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
                `,  [
                    riderId,
                    segmentEffortImperial.segmentid,
                    segmentEffortImperial.effortid,
                    segmentEffortImperial.stravaid,
                    segmentEffortImperial.elapsed_time,
                    segmentEffortImperial.moving_time,
                    segmentEffortImperial.start_date,
                    segmentEffortImperial.distance,
                    segmentEffortImperial.start_index,
                    segmentEffortImperial.end_index,
                    segmentEffortImperial.average_cadence,
                    segmentEffortImperial.average_watts,
                    segmentEffortImperial.average_heartrate,
                    segmentEffortImperial.max_heartrate
                    ]
            );
        }
    }
    catch(error){
        getFastifyLogger(fastify).error({ err: error }, 'Database error inserting starred segment effort');
        throw new TypeError(`Database error in upsertStarredSegmentEffort inserting new segment effor: ${error}`);
    }
}



const updateSegmentStats = async (
  fastify: FastifyInstance,
  riderId: string | number,
  segment: StravaSegment,
) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if( isEmpty(segment)){
        throw new TypeError("Invalid parameter: segment object must exist");
    }

    const segmentCountUpdate = convertSegmentToUpdateCount(segment);
    if(allValuesDefined(segmentCountUpdate,'updateSegmentStats:segmentCountUpdate' )){
        try{
            await fastify.pg.query(`
                UPDATE segmentsstrava
                SET
                    total_elevation_gain = $1,
                    total_effort_count = $2,
                    athlete_count = $3,
                    effort_count = $4
                WHERE
                    riderid = $5
                    AND id = $6
                `,  [
                        segmentCountUpdate.total_elevation_gain,
                        segmentCountUpdate.total_effort_count,
                        segmentCountUpdate.athlete_count,
                        segmentCountUpdate.effort_count,
                        riderId,
                        segmentCountUpdate.id
                    ]
                );
        }
        catch(error){
            getFastifyLogger(fastify).error({ err: error }, 'Database error updating segment stats');
            throw new TypeError(`Database error in updateSegmentStats: ${error}`);
        }
    }
}



const processRideSegments = async (fastify: FastifyInstance, riderId: string | number, stravaRideDetail: StravaRideDetail, tokens: StravaTokens) => {
    if( isEmpty(stravaRideDetail)) return false;

    if('segment_efforts' in stravaRideDetail){
        for (const segmentEffort of stravaRideDetail.segment_efforts ?? []) {
                if( segmentEffort?.segment?.starred){
                    // Make sure that the starred segment exists in OCD Cyclist db.
                    await upsertStarredSegment(fastify, riderId, segmentEffort.segment);

                        // Now insert the segment effort
                    await upsertStarredSegmentEffort(fastify, riderId, segmentEffort);

                    // Now refresh the segments count statistics
                    const segmentResponse = await getStravaSegmentById(tokens.accesstoken, segmentEffort.segment.id);
                    await updateSegmentStats(fastify, riderId, segmentResponse);
                }
        }
    }
}



const updateStarredSegments = async (fastify: FastifyInstance, riderId: string | number, starredSegments: StravaSegment[], tokens: StravaTokens) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if( isEmpty(starredSegments) || !Array.isArray(starredSegments) || starredSegments.length === 0) return false;

    for( let i = 0; i < starredSegments.length; i++ ){
        try{
            const segment = starredSegments[i];
            const segmentImperial = convertSegmentToImperial(segment);

            await fastify.pg.query(`
                INSERT INTO segmentsstrava (
                    riderid,
                    id,
                    name,
                    distance,
                    average_grade,
                    maximum_grade,
                    elevation_high,
                    elevation_low,
                    start_latitude,
                    start_longitude,
                    end_latitude,
                    end_longitude,
                    climb_category,
                    starred_date,
                    pr_time,
                    pr_date
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
                ON CONFLICT (riderid, id)
                DO UPDATE SET
                    name = EXCLUDED.name,
                    distance = EXCLUDED.distance,
                    average_grade = EXCLUDED.average_grade,
                    maximum_grade = EXCLUDED.maximum_grade,
                    elevation_high = EXCLUDED.elevation_high,
                    elevation_low = EXCLUDED.elevation_low,
                    start_latitude = EXCLUDED.start_latitude,
                    start_longitude = EXCLUDED.start_longitude,
                    end_latitude = EXCLUDED.end_latitude,
                    end_longitude = EXCLUDED.end_longitude,
                    climb_category = EXCLUDED.climb_category,
                    starred_date = EXCLUDED.starred_date,
                    pr_time = EXCLUDED.pr_time,
                    pr_date = EXCLUDED.pr_date;

                    `,  [
                    riderId,
                    segmentImperial.id,
                    segmentImperial.name,
                    segmentImperial.distance,
                    segmentImperial.average_grade,
                    segmentImperial.maximum_grade,
                    segmentImperial.elevation_high,
                    segmentImperial.elevation_low,
                    segmentImperial.start_latitude,
                    segmentImperial.start_longitude,
                    segmentImperial.end_latitude,
                    segmentImperial.end_longitude,
                    segmentImperial.climb_category,
                    segmentImperial.starred_date,
                    segmentImperial.pr_time,
                    segmentImperial.pr_date
                    ]
            );

            // Now refresh the segments count statistics
            const segmentResponse = await getStravaSegmentById(tokens.accesstoken, segment.id);
            await updateSegmentStats(fastify, riderId, segmentResponse);
        }
        catch(error){
            getFastifyLogger(fastify).error({ err: error }, 'Database error updating starred segments');
        }
    }
}



const processSegmentEfforts = async (fastify: FastifyInstance, riderId: string | number, segmentEfforts: StravaSegmentEffort[]) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if( isEmpty(segmentEfforts) || !Array.isArray(segmentEfforts) || segmentEfforts.length === 0) return;

    for( let i = 0; i < segmentEfforts.length; i++){
        await upsertStarredSegmentEffort(fastify, riderId, segmentEfforts[i]);
    }
}



const getSegmentEffortsByRideID = async (fastify: FastifyInstance, riderId: string | number, rideid: number) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(rideid)) {
        throw new TypeError("Invalid parameter: rideid must be an integer");
    }

    const params = [riderId, rideid];

    let query = `
        SELECT
            rideid,
            date,
            stravaid,
            effortid,
            elapsed_time,
            moving_time,
            distance,
            starttime,
            endtime,
            average_cadence,
            average_watts,
            average_heartrate,
            max_heartrate,
            name,
            climb_category,
            effort_count,
            rank,
            id
        FROM
            get_ride_segment_efforts($1, $2);
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows) && rows.length >= 0){
            return rows;
        }
        return {};

    } catch (error) {
        throw new Error(`Database error fetching getSegmentEffortsByRideID with riderId ${riderId} rideid ${rideid}: ${errorMessage(error)}`);//th
    }
}



const getSegmentEfforts = async (fastify: FastifyInstance, riderId: string | number, segmentId: number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if( !isIntegerValue(Number(segmentId))){
        throw new TypeError("Invalid parameter: segmentId must be an integer");
    }
    let query = `
    SELECT
        rank,
        id,
        strava_rideid,
        strava_effortid,
        segment_name,
        distance,
        total_elevation_gain,
        start_date,
        elapsed_time,
        moving_time,
        average_cadence,
        average_watts,
        average_heartrate,
        max_heartrate,
        start_index,
        end_index,
        tags
    FROM
        get_segment_effort_rank($1, $2);
    `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getSegmentEfforts for riderId ${riderId} segmentId ${segmentId}`);//th

    } catch (error) {
        throw new Error(`Database error for getSegmentEfforts with riderId ${riderId} segmentId ${segmentId}: ${errorMessage(error)}`);//th
    }
}



const getSegmentEffortsByDOW = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        select
            segmentname,
            id,
            monday,
            tuesday,
            wednesday,
            thursday,
            friday,
            saturday,
            sunday,
            totalattempts,
            tags
        from get_segment_attempts_by_day($1);
    `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for get_segment_attempts_by_day for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error for get_segment_attempts_by_day with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getSegmentEffortsByMonth = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        select
            segmentname,
            id,
            january,
            february,
            march,
            april,
            may,
            june,
            july,
            august,
            september,
            october,
            november,
            december,
            totalattempts,
            tags
        from
            get_segment_attempts_by_month($1);
        `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for get_segment_attempts_by_month for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error for get_segment_attempts_by_month with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getSegmentEffortUpdateRequests = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        Select riderid, stravaid, fulfilled from segmentsstravaeffortupdaterequest where riderid = $1 and fulfilled = false;
    `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getSegmentEffortUpdateRequests for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error for getSegmentEffortUpdateRequests with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const updateSegmentEffortUpdateRequest = async (fastify: FastifyInstance, riderId: string | number, segmentId: number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if( !isIntegerValue(Number(segmentId))){
        throw new TypeError("Invalid parameter: segmentId must be an integer");
    }

    let query = `
        Update segmentsstravaeffortupdaterequest
        set fulfilled = true
        where riderid = $1 and stravaid = $2 and fulfilled = false;
    `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for updateSegmentEffortUpdateRequest for riderId ${riderId} segmentId ${segmentId}`);//th

    } catch (error) {
        throw new Error(`Database error for updateSegmentEffortUpdateRequest with riderId ${riderId} segmentId ${segmentId}: ${errorMessage(error)}`);//th
    }
}



function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

module.exports = {
    getFirstSegmentEffortDate,
    getStarredSegments,
    upsertStarredSegment,
    upsertStarredSegmentEffort,
    updateSegmentStats,
    processRideSegments,
    updateStarredSegments,
    processSegmentEfforts,
    getSegmentEffortsByRideID,
    getSegmentEfforts,
    getSegmentEffortsByDOW,
    getSegmentEffortsByMonth,
    getSegmentEffortUpdateRequests,
    updateSegmentEffortUpdateRequest,
};
