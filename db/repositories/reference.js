const { isRiderId, isFastify } = require('../../utility/general');

const getReferencePowerLevels = async (fastify, riderId) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `
        SELECT
            level,
            rank,
            sec0005,
            sec0060,
            sec0300,
            sec1200
        FROM
            get_rider_reference_powerlevels($1);
    `;

    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getReferencePowerLevels for riderId ${riderId}`);

    } catch (error) {
        throw new Error(`Database error fetching getReferencePowerLevels with riderId ${riderId}: ${error.message}`);
    }
}



module.exports = {
    getReferencePowerLevels,
};
