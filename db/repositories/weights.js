const { isRiderId, isFastify, isValidDate, isValidNumber } = require('../../utility/general');

const upsertWeight = async (fastify, riderId, date, weight, bodyfatfraction, bodyh2ofraction) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if(!isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be valid");
    }

    if(!isValidDate(date)){
        throw new TypeError("Invalid parameter: date must be valid");
    }

    if(!isValidNumber(weight)){
        throw new TypeError("Invalid parameter: weight must be valid");
    }

    if(!isValidNumber(bodyfatfraction)){
        throw new TypeError("Invalid parameter: bodyfatfraction must be valid");
    }

    if(!isValidNumber(bodyh2ofraction)){
        throw new TypeError("Invalid parameter: bodyh2ofraction must be valid");
    }

    try{
        const result = await fastify.pg.query(`
            INSERT INTO riderweight (riderId, date, weight, bodyfatfraction, bodyh2ofraction) VALUES (
                $1, $2, $3, $4, $5
            )
            ON CONFLICT (riderid, date)
            DO UPDATE SET
                weight = EXCLUDED.weight,
                bodyfatfraction = EXCLUDED.bodyfatfraction,
                bodyh2ofraction = EXCLUDED.bodyh2ofraction,
                updatedttm = CURRENT_TIMESTAMP
            RETURNING riderid, date, weight, bodyfatfraction, bodyh2ofraction;
            `,  [
                riderId,
                date,
                weight,
                bodyfatfraction,
                bodyh2ofraction
            ]
        );
        return result;
    }
    catch(error){
        console.error(`Database error in upsertWeight inserting / updating new weight for riderid ${riderId}:`, error.message);
    }
}



const getWeightTrackerData = async (fastify, riderId) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        Select
            date,
            weight,
            weight7,
            weight30,
            weight365,
            bodyfatfraction,
            bodyfatfraction7,
            bodyfatfraction30,
            bodyfatfraction365,
            bodyh2ofraction,
            bodyh2ofraction7,
            bodyh2ofraction30,
            bodyh2ofraction365
        from
            riderweight
        WHERE riderid = $1
        order by date desc
        limit 1;
    `;
    const params = [riderId];

    try {
        // This will automatically release the one-time-use connection.
        const result = await fastify.pg.query(query, params);

        return result;

    } catch (err) {
        throw new Error(`Database error fetching getWeightTrackerData with riderId ${riderId}: ${err.message}`);//th
    }
}



const getWeightPeriodData = async (fastify, riderId, period) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }
    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let periodToUse = typeof(period) === 'string' ? period.toLowerCase().trim() : 'month';

    let query = `
        SELECT
            date,
            weight,
            weight7,
            weight30,
            weight365,
            bodyfatfraction,
            bodyfatfraction7,
            bodyfatfraction30,
            bodyfatfraction365,
            bodyh2ofraction,
            bodyh2ofraction7,
            bodyh2ofraction30,
            bodyh2ofraction365
        FROM
            get_riderweight_by_daterange($1,$2);
    `;
    const params = [riderId, periodToUse];

    try {
        // This will automatically release the one-time-use connection.
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getWeightPeriodData for riderId ${riderId} period: ${periodToUse}`);//th
    } catch (err) {
        throw new Error(`Database error fetching getWeightPeriodData with riderId ${riderId}: ${err.message}`);//th
    }
}



module.exports = {
    upsertWeight,
    getWeightTrackerData,
    getWeightPeriodData,
};
