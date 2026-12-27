import type { FastifyInstance } from 'fastify';

const { isRiderId, isFastify } = require('../../utility/general');

type DashboardRow = Record<string, unknown>;

const getDashboard = async (
  fastify: FastifyInstance,
  riderId: string | number,
): Promise<DashboardRow> =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `SELECT * FROM summarize_rides_and_goals($1)`;
    const params = [riderId];

    try {
        const { rows } = await fastify.pg.query<DashboardRow>(query, params);
        if(Array.isArray(rows) && rows.length > 0){
            return rows[0];
        }
        throw new Error(`Invalid data for getDashboard for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getDashboard with riderId ${riderId}: ${errorMessage(error)}`);
    }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

module.exports = {
    getDashboard,
};
