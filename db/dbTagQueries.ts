import type { FastifyInstance } from 'fastify';

const { isRiderId, isFastify, isLocationId, isAssignmentId, isValidTagArray } = require('../utility/general');

type TagRow = {
  tagid?: number;
  riderid?: number;
  name: string;
  description?: string;
};

type TagQueryResult<Row = TagRow> = {
  rows: Row[];
  rowCount?: number | null;
};

type RemoveTagResult = {
  statusCode: number;
  message: string;
  details: { riderId: number; name: string } | TagRow;
};

const getTags = async (fastify: FastifyInstance, riderId: string | number): Promise<TagRow[]> =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    let query = `Select name from tags where riderid = $1 order by name;`;
    const params = [riderId];

    try {
        // This will automatically release the one-time-use connection.
        const { rows } = await fastify.pg.query<TagRow>(query, params);

        if (rows.length === 0) {
            return [];
        }

        return rows;
    } catch (err) {
        throw new Error(`Database error getTags with riderId ${riderId}: ${errorMessage(err)}`);
    }
}

const addTag = async (
  fastify: FastifyInstance,
  riderId: string | number,
  name: string,
  description: string,
): Promise<TagQueryResult<TagRow>> =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if( typeof(name) !== 'string' || name.trim().length === 0 || name.trim().length > 30){
        throw new TypeError("Tag name must have at least one non-blank character and 30 characters or less");
    }

    if( typeof(description) !== 'string' || description.trim().length === 0 || description.trim().length > 255){
        throw new TypeError("Tag description must have at least one non-blank character and fewer than 255 characters");
    }

    try{
        return await fastify.pg.query<TagRow>(`
            INSERT INTO tags (
                riderid,
                name,
                description
            )
            VALUES ($1, $2, $3)
            ON CONFLICT (riderid, name)
            DO UPDATE SET
                description = EXCLUDED.description
            RETURNING tagid, riderid, name, description;
                `,  [
                riderId,
                name,
                description
                ]
        );
    }
    catch(error){
        throw new Error(`Database error addTag for riderId ${riderId}: ${errorMessage(error)}`);
    }
}

const removeTag = async (
  fastify: FastifyInstance,
  riderId: string | number,
  name: string,
): Promise<RemoveTagResult> => {
    // Parameter validation
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if (!isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 30) {
        throw new TypeError("Tag name must have at least one non-blank character and 30 characters or less");
    }

    try {
        // Execute the delete operation
        const result = await fastify.pg.query<TagRow>(
            `DELETE FROM tags WHERE riderid = $1 AND name = $2 RETURNING *;`,
            [riderId, name]
        );

        // Check if any rows were deleted
        if (result.rowCount === 0) {
            return {
                statusCode: 404,
                message: "Tag not found for deletion",
                details: { riderId: Number(riderId), name }
            };
        }

        // Successfully deleted
        return {
            statusCode: 200,
            message: "Tag deleted successfully",
            details: result.rows[0]  // Return the deleted tag details
        };

    } catch (error) {
        // Handle database errors
        throw new Error(`Database error in removeTag for riderId ${riderId}: ${errorMessage(error)}`);
    }
};

const assignTags = async (
  fastify: FastifyInstance,
  riderId: string | number,
  locationId: number,
  assignmentId: number,
  tags: string[],
): Promise<TagQueryResult<{ success: boolean }>> =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if (!isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isLocationId(locationId)) {
        throw new TypeError("locationId must be an integer");
    }

    if (!isAssignmentId(assignmentId)) {
        throw new TypeError("assignmentId must be an integer");
    }

    if (!isValidTagArray(tags)) {
        throw new TypeError("One or more tag names are invalid.");
    }

    try{
        const result = await fastify.pg.query<{ success: boolean }>(
            `SELECT * FROM assign_tags_to_location($1, $2, $3, $4::text[])`,
            [riderId, locationId, assignmentId, tags]
        );
        return result;
    }
    catch(error){
        throw new Error(`Database error assigning tags for riderId ${riderId} at location ${locationId}: ${errorMessage(error)}`);
    }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

module.exports = {
    getTags,
    addTag,
    removeTag,
    assignTags,
};