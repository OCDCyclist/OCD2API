import type { FastifyInstance } from 'fastify';

const { isRiderId, isFastify } = require('../../utility/general');

type ReferenceLevelRow = {
  level: string;
  rank: number;
  sec0005: number;
  sec0060: number;
  sec0300: number;
  sec1200: number;
};

const getReferencePowerLevels = async (
  fastify: FastifyInstance,
  riderId: string | number,
): Promise<ReferenceLevelRow[]> =>{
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
        const { rows } = await fastify.pg.query<ReferenceLevelRow>(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getReferencePowerLevels for riderId ${riderId}`);

    } catch (error) {
        throw new Error(`Database error fetching getReferencePowerLevels with riderId ${riderId}: ${errorMessage(error)}`);
    }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

module.exports = {
    getReferencePowerLevels,
};
