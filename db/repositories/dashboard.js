const { isRiderId, isFastify } = require('../../utility/general');

const getDashboard = async (fastify, riderId) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `SELECT * FROM summarize_rides_and_goals($1)`;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows) && rows.length > 0){
            return rows[0];
        }
        throw new Error(`Invalid data for getDashboard for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getDashboard with riderId ${riderId}: ${error.message}`);//th
    }
}



module.exports = {
    getDashboard,
};
