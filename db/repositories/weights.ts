import type { FastifyInstance } from 'fastify';

const { isRiderId, isFastify, isValidDate, isValidNumber } = require('../../utility/general');
const { getFastifyLogger } = require('../../logging/logger');

type WeightRow = {
  riderid?: number;
  date: string;
  weight: number;
  weight7?: number;
  weight30?: number;
  weight365?: number;
  bodyfatfraction: number;
  bodyfatfraction7?: number;
  bodyfatfraction30?: number;
  bodyfatfraction365?: number;
  bodyh2ofraction: number;
  bodyh2ofraction7?: number;
  bodyh2ofraction30?: number;
  bodyh2ofraction365?: number;
};

type WeightQueryResult = { rows: WeightRow[]; rowCount?: number | null };

const upsertWeight = async (
  fastify: FastifyInstance,
  riderId: string | number,
  date: string,
  weight: number,
  bodyfatfraction: number,
  bodyh2ofraction: number,
): Promise<WeightQueryResult | undefined> => {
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
        const result = await fastify.pg.query<WeightRow>(`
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
        getFastifyLogger(fastify).error({ err: error, riderId }, 'Database error upserting rider weight');
    }
}



const getWeightTrackerData = async (
  fastify: FastifyInstance,
  riderId: string | number,
): Promise<WeightQueryResult> =>{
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
        const result = await fastify.pg.query<WeightRow>(query, params);

        return result;

    } catch (err) {
        throw new Error(`Database error fetching getWeightTrackerData with riderId ${riderId}: ${errorMessage(err)}`);
    }
}



const getWeightPeriodData = async (
  fastify: FastifyInstance,
  riderId: string | number,
  period: string | undefined,
): Promise<WeightRow[]> =>{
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
        const { rows } = await fastify.pg.query<WeightRow>(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getWeightPeriodData for riderId ${riderId} period: ${periodToUse}`);//th
    } catch (err) {
        throw new Error(`Database error fetching getWeightPeriodData with riderId ${riderId}: ${errorMessage(err)}`);
    }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

module.exports = {
    upsertWeight,
    getWeightTrackerData,
    getWeightPeriodData,
};
