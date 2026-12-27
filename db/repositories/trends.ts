import type { FastifyInstance } from 'fastify';
import type { operations } from '../../contracts/openapi';

const { isRiderId, isFastify } = require('../../utility/general');

const getCummulatives = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `SELECT * FROM get_rider_cummulatives_recent($1)`;
    const params = [riderId];

    try {
        // This will automatically release the one-time-use connection.
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getCummulatives for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getCummulatives with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getCummulativesByYear = async (fastify: FastifyInstance, riderId: string | number, years: number[]) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if (!isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!Array.isArray(years)) {
        throw new TypeError("Invalid parameter: years values must be an array");
    }

    if(years.length > 0 && !years.every(Number.isInteger)){
        throw new TypeError("Invalid parameter: years values must be integers");
    }

    let query = `SELECT * FROM public.get_rider_cummulatives($1, $2)`;
    const params = [riderId, years];

    try {
        // This will automatically release the one-time-use connection.
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getCummulativesByYear for riderId ${riderId} years: ${JSON.stringify(years)}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getCummulativesByYear with riderId ${riderId} years: ${JSON.stringify(years)}: ${errorMessage(error)}`);//th
    }
}



const getYearAndMonth = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `SELECT * FROM get_rider_metrics_by_year_month($1)`;
    const params = [riderId];

    try {
        // This will automatically release the one-time-use connection.
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getYearAndMonth for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getYearAndMonth with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getYearAndDOW = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `SELECT * FROM get_rider_metrics_by_year_dow($1)`;
    const params = [riderId];

    try {
        // This will automatically release the one-time-use connection.
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getYearAndDOW for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getYearAndDOW with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getMonthAndDOM = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `SELECT * FROM get_rider_metrics_by_month_dom($1)`;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getMonthAndDOM for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getMonthAndDOM with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getStreaks_1_day = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            start_date,
            end_date,
            streak_length
        FROM
            get_rider_streaks_1_day($1);
    `;

    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getStreaks_1_day for riderId ${riderId}`);

    } catch (error) {
        throw new Error(`Database error fetching getStreaks_1_day with riderId ${riderId}: ${errorMessage(error)}`);
    }
}

const getStreaks_7days200 = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            start_date,
            end_date,
            streak_length
        FROM
            get_rider_streaks_7_day($1);
    `;

    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getStreaks_1_day for riderId ${riderId}`);

    } catch (error) {
        throw new Error(`Database error fetching getStreaks_1_day with riderId ${riderId}: ${errorMessage(error)}`);
    }
}

const getMilestoness_TenK = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            ride_date,
            distance_miles
        FROM
            get_rider_distance_milestones($1)
        ORDER BY
            ride_date;
    `;

    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getMilestoness_TenK for riderId ${riderId}`);

    } catch (error) {
        throw new Error(`Database error fetching getMilestoness_TenK with riderId ${riderId}: ${errorMessage(error)}`);
    }
}

const getOutdoorIndoor = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            year,
            distance_outdoor,
            distance_indoor,
            total_distance,
            pct_outdoor,
            pct_indoor
        FROM
            get_yearly_trainer_distance_summary($1)
        ORDER BY
            year desc;
    `;

    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for get_yearly_trainer_distance_summary for riderId ${riderId}`);

    } catch (error) {
        throw new Error(`Database error fetching get_yearly_trainer_distance_summary with riderId ${riderId}: ${errorMessage(error)}`);
    }
}

const getOutdoorIndoorYearMonth = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            year,
            month,
            distance_outdoor,
            distance_indoor,
            total_distance,
            pct_outdoor,
            pct_indoor
        FROM
            get_yearly_monthly_trainer_distance_summary($1)
        ;
    `;

    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for get_yearly_trainer_distance_summary for riderId ${riderId}`);

    } catch (error) {
        throw new Error(`Database error fetching get_yearly_trainer_distance_summary with riderId ${riderId}: ${errorMessage(error)}`);
    }
}

const getRideDayFractions = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        Select
            year_month,
            ride_days_count,
            days_in_month,
            fraction_of_days_with_rides
        from
            get_rider_ride_day_fractions($1)
        Order by
            year_month desc;
    `;

    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRideDayFractions for riderId ${riderId}`);

    } catch (error) {
        throw new Error(`Database error fetching getRideDayFractions with riderId ${riderId}: ${errorMessage(error)}`);
    }
}

const getRiderCenturies = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        Select
            year,
            month,
            day,
            total_distance
        from get_rider_centuries($1);
    `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for get_rider_centuries for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching get_rider_centuries with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}

const getRiderCenturiesDetail = async (fastify: FastifyInstance, riderId: string | number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        Select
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
        from get_rider_centuries_detail($1);
    `;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for get_rider_centuries_detail for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching get_rider_centuries_detail with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}


function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

module.exports = {
    getCummulatives,
    getCummulativesByYear,
    getYearAndMonth,
    getYearAndDOW,
    getMonthAndDOM,
    getStreaks_1_day,
    getStreaks_7days200,
    getMilestoness_TenK,
    getOutdoorIndoor,
    getOutdoorIndoorYearMonth,
    getRideDayFractions,
    getRiderCenturies,
    getRiderCenturiesDetail,
};
