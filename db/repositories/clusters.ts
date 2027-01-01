import type { FastifyInstance } from 'fastify';

const { isRiderId, isIntegerValue, isFastify } = require('../../utility/general');
const { getFastifyLogger } = require('../../logging/logger');

const getRidesForClusteringByYear = async (fastify: FastifyInstance, riderId: string | number, clusterId: number) => {
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(clusterId)) {
        throw new TypeError("Invalid parameter: clusterId must be an integer");
    }

    const params = [riderId, clusterId];

    const query = `
        SELECT
            a.rideid,
            a.distance,
            a.speedavg,
            a.elevationgain,
            a.hravg,
            a.powernormalized
        FROM
            rides a inner join clusters b
            on a.riderid = b.riderid
        WHERE
            a.riderid = $1
            and b.clusterid = $2
            AND a.distance >= 10
            AND a.speedavg > 1
            AND a.elevationgain > 01
            AND a.hravg > 01
            AND powernormalized > 10
            AND EXTRACT(YEAR FROM date)::INT >= b.startyear
            AND EXTRACT(YEAR FROM date)::INT < (b.endyear+1);
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesForClusteringByYear for riderId ${riderId} clusterId ${clusterId}`);

    } catch (error) {
        throw new Error(`Database error fetching getRidesForClusteringByYear with riderId ${riderId} clusterId ${clusterId}: ${errorMessage(error)}`);
    }
}



const updateRidesForClustering = async (fastify: FastifyInstance, riderId: string | number, clusterData: Array<{ rideid: number; clusterid: number; cluster: number }>) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    const insertQuery = `
        INSERT INTO ride_clusters (riderId, rideid, clusterid, cluster)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (riderid, rideid) DO UPDATE
        SET cluster = EXCLUDED.cluster;
    `;

    let count = 0;
    try {
        for (const { rideid, clusterid, cluster } of clusterData) {
            await fastify.pg.query(insertQuery, [riderId, rideid, clusterid, cluster]);
            count++;
        }
    } catch (error) {
        throw new Error(`Database error updating rides for clusters ${riderId}: ${errorMessage(error)}`);//th
    }
    return count > 0;
}



const updateClusterCentroids = async (fastify: FastifyInstance, riderId: string | number, clusterid: number, centroids: number[][]) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(clusterid)) {
        throw new TypeError("Invalid parameter: clusterid must be an integer");
    }

    if ( !Array.isArray(centroids) || centroids.length === 0) {
        throw new TypeError("Invalid parameter: centroids is not valid");
    }

    const insertCentroidQuery = `
        INSERT INTO cluster_centroids (riderid, clusterid, cluster, distance, speedavg, elevationgain, hravg, powernormalized, distance_n, speedavg_n, elevationgain_n, hravg_n, powernormalized_n)
        VALUES ($1, $2, $3, ROUND($4, 2), ROUND($5, 2), ROUND($6, 2), ROUND($7, 2), ROUND($8, 2), ROUND($9, 2), ROUND($10, 2), ROUND($11, 2), ROUND($12, 2), ROUND($13, 2))
        ON CONFLICT (riderid, clusterid, cluster) DO UPDATE
        SET
            distance = ROUND(EXCLUDED.distance, 2),
            speedavg = ROUND(EXCLUDED.speedavg, 2),
            elevationgain = ROUND(EXCLUDED.elevationgain, 2),
            hravg = ROUND(EXCLUDED.hravg, 2),
            powernormalized = ROUND(EXCLUDED.powernormalized, 2),
            distance_n = ROUND(EXCLUDED.distance_n, 2),
            speedavg_n = ROUND(EXCLUDED.speedavg_n, 2),
            elevationgain_n = ROUND(EXCLUDED.elevationgain_n, 2),
            hravg_n = ROUND(EXCLUDED.hravg_n, 2),
            powernormalized_n = ROUND(EXCLUDED.powernormalized_n, 2);
        `;

    let count = 0;
    try {
        centroids.forEach((centroid, clusterIndex) => {
            fastify.pg.query(insertCentroidQuery, [riderId, clusterid, clusterIndex, ...centroid]);
            count++;
        });
    } catch (error) {
        throw new Error(`Database error updating centroids for clusters ${riderId}: ${errorMessage(error)}`);//th
    }
    try{
        // this updates cluster names assuming Hilly for most elevation, race for most power, easy for lowest hr and temp for what is left.
        const updateClusterNames = 'CALL update_cluster_names($1)';
        await fastify.pg.query(updateClusterNames, [riderId]);
    }
    catch(error){
        throw new Error(`Database error updating centroids names and colors for riderId ${riderId}: ${errorMessage(error)}`);//th
    }

    return count > 0;
}



const getAllClusterCentroids = async (fastify: FastifyInstance, riderId: string | number) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    const params = [riderId];

    let query = `
        SELECT
            b.distance,
            b.speedavg,
            b.elevationgain,
            b.hravg,
            b.powernormalized,
            b.distance_n,
            b.speedavg_n,
            b.elevationgain_n,
            b.hravg_n,
            b.powernormalized_n
        FROM
            clusters a inner join cluster_centroids b
            on a.clusterid = b.clusterid
        WHERE
            a.riderid = $1;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getAllClusterCentroids for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getAllClusterCentroids with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getClusterCentroidDefinitions = async (fastify: FastifyInstance, riderId: string | number) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    const params = [riderId];

    let query = `
        SELECT
            clusterid,
            startYear,
            endYear,
            cluster,
            distance,
            speedavg,
            elevationgain,
            hravg,
            powernormalized,
            name,
            color,
            ride_count
        FROM
            get_cluster_definitions_with_ride_counts($1)
        ORDER BY
            startYear,
            endYear,
            cluster;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getClusterDefinitions for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getClusterDefinitions with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getRidesforCluster = async (fastify: FastifyInstance, riderId: string | number, clusterId: number, cluster: number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(clusterId)) {
        throw new TypeError("Invalid parameter: clusterId must be an integer");
    }

    if ( !isIntegerValue(cluster)) {
        throw new TypeError("Invalid parameter: cluster must be an integer");
    }

    let query = `
        SELECT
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
        FROM
            get_all_rides_for_cluster($1, $2, $3);
        `;
    const params = [riderId, clusterId, cluster];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesforCluster for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRidesforCluster with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getRidesforCentroid = async (fastify: FastifyInstance, riderId: string | number, clusterId: number) =>{
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if( !isRiderId(riderId)){
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if (!isIntegerValue(clusterId)) {
        throw new TypeError("Invalid parameter: clusterId must be an integer");
    }

    let query = `
        SELECT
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
        color,
        clusterIndex
        FROM
        get_all_rides_for_cluster($1, $2);
    `;
    const params = [riderId, clusterId];

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getRidesforCluster for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getRidesforCluster with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getDistinctClusterCentroids = async (fastify: FastifyInstance, riderId: string | number) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    const params = [riderId];

    let query = `
        SELECT
            clusterid,
            startyear,
            endyear,
            clustercount,
            active
        FROM
            clusters
        WHERE
            riderid = $1
        ORDER BY
            startYear,
            endYear,
            clustercount;`;
    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getDistinctClusterCentroids for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getDistinctClusterCentroids with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getClusterDefinition = async (fastify: FastifyInstance, riderId: string | number, clusterId: number) =>{
    // Returns the single record that defines the clustering to do for the requested clusterid.
    // It should return only one record if valid and zero records if invalid.
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(clusterId)) {
        throw new TypeError("Invalid parameter: clusterId must be integers");
    }

    const params = [riderId, clusterId];

    let query = `
        SELECT
            clusterid,
            startyear,
            endyear,
            clustercount,
            fields,
            active
        FROM
            clusters
        WHERE
            riderid = $1
            and clusterid = $2;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getClusterDefinition for riderId ${riderId} clusterid ${clusterId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getClusterDefinition with riderId ${riderId} clusterid ${clusterId}: ${errorMessage(error)}`);//th
    }
}



const getAllClusterDefinitions = async (fastify: FastifyInstance, riderId: string | number) =>{
    // Returns the all cluster definitions for the riderid.
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    const params = [riderId];

    let query = `
        SELECT
            clusterid,
            startyear,
            endyear,
            clustercount,
            fields,
            active
        FROM
            clusters
        WHERE
            riderid = $1
        ORDER BY
            startyear,
            endyear;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getAllClusterDefinitions for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getAllClusterDefinitions for riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const getActiveCentroid = async (fastify: FastifyInstance, riderId: string | number) =>{
    // Returns the single record that defines the clustering to do for the requested riderId
    // It should return only one record if valid and zero records if invalid.
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    const params = [riderId];

    let query = `
        SELECT
            clusterid
        FROM
            clusters
        WHERE
            riderid = $1
            and active = true
            limit 1;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows) && rows.length > 0){
            return rows[0].clusterid;
        }
        return null

    } catch (error) {
        throw new Error(`Database error fetching getActiveCentroid with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const setClusterActive = async (fastify: FastifyInstance, riderId: string | number, clusterId: number) =>{
    // Set the selected cluster to be active and sets all other clusters to be inactive
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(clusterId)) {
        throw new TypeError("Invalid parameter: clusterId must be an integer");
    }

    const params = [riderId, clusterId];

    let query = `
        UPDATE public.clusters
        SET active = CASE
                        WHEN clusterid = $2 THEN TRUE
                        ELSE FALSE
                    END
        WHERE riderid = $1;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for clusterSetActive for riderId ${riderId} clusterId ${clusterId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getActiveCentroid with riderId ${riderId} clusterId ${clusterId}: ${errorMessage(error)}`);//th
    }
}



const getClusterCentroids = async (fastify: FastifyInstance, riderId: string | number, clusterid: number) =>{
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(clusterid)) {
        throw new TypeError("Invalid parameter: clusterid must be a valid balue");
    }

    const params = [riderId, clusterid];

    let query = `
        SELECT
            a.clusterid,
            a.startyear,
            a.endyear,
            b.cluster,
            b.distance,
            b.speedavg,
            b.elevationgain,
            b.hravg,
            b.powernormalized
        FROM
            clusters a inner join cluster_centroids b
            on a.clusterid = b.clusterid
        WHERE
            a.riderid = $1
            and a.clusterid = $2;
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for getClusterCentroids for riderId ${riderId}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getClusterCentroids with riderId ${riderId}: ${errorMessage(error)}`);//th
    }
}



const setClusterCentroidName = async (fastify: FastifyInstance, riderId: string | number, clusterId: number, clusterNumber: number, name: string) =>{
    // Set the selected cluster to be active and sets all other clusters to be inactive
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(clusterId)) {
        throw new TypeError("Invalid parameter: clusterId must be an integer");
    }

    if ( !isIntegerValue(clusterNumber)) {
        throw new TypeError("Invalid parameter: clusterNumber must be an integer");
    }

    if ( typeof(name) !== 'string') {
        throw new TypeError("Invalid parameter: name must be valid text");
    }

    const params = [riderId, clusterId, clusterNumber, name];

    let query = `
        UPDATE public.cluster_centroids
        SET name = $4
        WHERE riderid = $1 and clusterid = $2 and cluster = $3
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for setClusterCentroidName for riderId ${riderId} clusterId ${clusterId} cluster ${clusterNumber}`);//th

    } catch (error) {
        throw new Error(`Database error fetching getActiveCentroid with riderId ${riderId} clusterId ${clusterId} cluster ${clusterNumber}: ${errorMessage(error)}`);//th
    }
}



const setClusterCentroidColor = async (fastify: FastifyInstance, riderId: string | number, clusterId: number, clusterNumber: number, color: string) =>{
    // Set the selected cluster to be active and sets all other clusters to be inactive
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(clusterId)) {
        throw new TypeError("Invalid parameter: clusterId must be an integer");
    }

    if ( !isIntegerValue(clusterNumber)) {
        throw new TypeError("Invalid parameter: clusterNumber must be an integer");
    }

    if ( typeof(color) !== 'string') {
        throw new TypeError("Invalid parameter: color must be valid text");
    }

    const params = [riderId, clusterId, clusterNumber, color];

    let query = `
        UPDATE public.cluster_centroids
        SET color = $4
        WHERE riderid = $1 and clusterid = $2 and cluster = $3
    `;

    try {
        const { rows } = await fastify.pg.query(query, params);
        if(Array.isArray(rows)){
            return rows;
        }
        throw new Error(`Invalid data for setClusterCentroidColor for riderId ${riderId} clusterId ${clusterId} cluster ${clusterNumber}`);//th

    } catch (error) {
        throw new Error(`Database error fetching setClusterCentroidColor with riderId ${riderId} clusterId ${clusterId} cluster ${clusterNumber}: ${errorMessage(error)}`);//th
    }
}



const upsertCluster = async (fastify: FastifyInstance, riderId: string | number, clusterId: number, startyear: number, endyear: number, clustercount: number, fields: string, active: boolean) => {
    if(!isFastify(fastify)){
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    try{
        const { rows } = await fastify.pg.query(`
            INSERT INTO public.clusters (riderid, startyear, endyear, clustercount, fields, active)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (riderid, startyear, endyear)
            DO UPDATE SET
                clustercount = EXCLUDED.clustercount,
                fields = EXCLUDED.fields,
                active = EXCLUDED.active,
                insertdttm = CURRENT_TIMESTAMP
            RETURNING clusterid;`,  [
                riderId,
                startyear,
                endyear,
                clustercount,
                fields,
                active,
                ]
            );
         return rows[0]?.clusterid;
    }
    catch(err){
        getFastifyLogger(fastify).error({ err }, 'Database error upserting cluster');
        return null;
    }
}



const deleteCluster = async (fastify: FastifyInstance, riderId: string | number, clusterId: number) =>{
    // Set the selected cluster to be active and sets all other clusters to be inactive
    if (!isFastify(fastify)) {
        throw new TypeError("Invalid parameter: fastify must be provided");
    }

    if ( !isRiderId(riderId)) {
        throw new TypeError("Invalid parameter: riderId must be an integer");
    }

    if ( !isIntegerValue(clusterId)) {
        throw new TypeError("Invalid parameter: clusterId must be an integer");
    }

    const params = [riderId, clusterId];

    const query = `
       SELECT delete_cluster($1, $2);
    `;
    try {
        await fastify.pg.query(query, params);

    } catch (error) {
        throw new Error(`Database error fetching deleteCluster with riderId ${riderId} clusterId ${clusterId}: ${errorMessage(error)}`);//th
    }
}



function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

module.exports = {
    getRidesForClusteringByYear,
    updateRidesForClustering,
    updateClusterCentroids,
    getAllClusterCentroids,
    getClusterCentroidDefinitions,
    getRidesforCluster,
    getRidesforCentroid,
    getDistinctClusterCentroids,
    getClusterDefinition,
    getAllClusterDefinitions,
    getActiveCentroid,
    setClusterActive,
    getClusterCentroids,
    setClusterCentroidName,
    setClusterCentroidColor,
    upsertCluster,
    deleteCluster,
};
