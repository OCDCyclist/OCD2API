import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const {
  getRidesforCluster,
  getRidesforCentroid,
  setClusterCentroidName,
  setClusterCentroidColor,
  getClusterCentroidDefinitions,
  getAllClusterDefinitions,
  getClusterDefinition,
  getDistinctClusterCentroids,
  getActiveCentroid,
  setClusterActive,
  deleteCluster,
  upsertCluster,
} = require('../db/repository')('clusters');
const { clusterRides } = require('../utility/clustering');
const { rideListContract } = require('../contracts/ride-schemas');
const {
  arrayContract,
  centroidDefinitionProperties,
  clusterDefinitionProperties,
  objectContract,
} = require('../contracts/api-schemas');

type ErrorResponse = { error: string };
type StatusResponse = { status: boolean; message: string };
type RideList = operations['getRidesByCluster']['responses'][200]['content']['application/json'];
type CentroidNameBody = operations['setClusterCentroidName']['requestBody']['content']['application/json'];
type CentroidColorBody = operations['setClusterCentroidColor']['requestBody']['content']['application/json'];
type CentroidList = operations['getAllClusterCentroids']['responses'][200]['content']['application/json'];
type SelectorList = operations['getDistinctClusterCentroids']['responses'][200]['content']['application/json'];
type ClusterDefinition = operations['getAllClusterDefinitions']['responses'][200]['content']['application/json'][number];
type ClusterDefinitionBody = operations['updateClusterDefinition']['requestBody']['content']['application/json'];
type ClusterIdQuery = { clusterId?: string };
type ClusterActionQuery = { clusterid?: string };

type ClusterReadsRoute = {
  Querystring: ClusterIdQuery & { cluster?: string };
  Reply: RideList | ErrorResponse;
};
type CentroidReadsRoute = {
  Querystring: ClusterIdQuery;
  Reply: RideList | ErrorResponse;
};
type ClusterActionRoute = {
  Querystring: ClusterActionQuery;
  Reply: StatusResponse | ErrorResponse;
};
type CentroidNameRoute = {
  Body: CentroidNameBody;
  Reply: StatusResponse | ErrorResponse;
};
type CentroidColorRoute = {
  Body: CentroidColorBody;
  Reply: StatusResponse | ErrorResponse;
};
type CentroidListRoute = { Reply: CentroidList | ErrorResponse };
type SelectorListRoute = { Reply: SelectorList | ErrorResponse };
type DefinitionRoute = {
  Querystring: { clusterId: string };
  Reply: ClusterDefinition | [] | ErrorResponse;
};
type DefinitionListRoute = { Reply: ClusterDefinition[] | ErrorResponse };
type DefinitionWriteRoute = {
  Body: ClusterDefinitionBody;
  Reply: StatusResponse | ErrorResponse;
};

function riderIdNumber(value: string | number): number | null {
  const result = Number.parseInt(String(value), 10);
  return Number.isNaN(result) ? null : result;
}

function queryInteger(value: string | undefined): number | null {
  const result = Number.parseInt(value ?? '', 10);
  return Number.isNaN(result) ? null : result;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function queueClusterTagUpdate(fastify: FastifyInstance, riderId: string | number, clusterId: number) {
  setImmediate(async () => {
    try {
      await fastify.pg.query('CALL update_ride_clusters_with_tags($1,$2)', [riderId, clusterId]);
    } catch (updateError) {
      console.error('Error updating cluster tags', updateError);
    }
  });
}

async function clusterRoutes(fastify: FastifyInstance) {

  fastify.get<ClusterReadsRoute>('/cluster/getRidesByCluster', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getRidesByCluster',
        summary: 'Get rides in a cluster',
        querystring: {
          type: 'object',
          required: ['clusterId', 'cluster'],
          properties: { clusterId: { type: 'integer' }, cluster: { type: 'integer' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { clusterId, cluster } = request.query;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const clusterIdValue = queryInteger(clusterId);
    if (clusterIdValue === null) {
      return reply.code(400).send({ error: 'Invalid or missing clusterId' });
    }

    const clusterValue = queryInteger(cluster);
    if (clusterValue === null) {
      return reply.code(400).send({ error: 'Invalid or missing cluster' });
    }

    try {
      const result = await getRidesforCluster(fastify, id, clusterIdValue, clusterValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error getRidesByCluster:', err);
      return reply.code(500).send({ error: 'Database error getRidesByCluster' });
    }
  });

  fastify.get<CentroidReadsRoute>('/cluster/getRidesByCentroid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { clusterId } = request.query;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    let clusterIdValue = queryInteger(clusterId);

    if (!clusterIdValue || clusterIdValue === 0) {
      await getActiveCentroid(fastify, id);
      clusterIdValue = 6;
    }

    try {
      const result = await getRidesforCentroid(fastify, id, clusterIdValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get<ClusterActionRoute>('/cluster/cluster', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { clusterid } = request.query;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const clusterIdValue = queryInteger(clusterid);

    if (clusterIdValue === null) {
      return reply.code(400).send({ error: 'Invalid or missing clusterIdValue' });
    }

    try {
      const result = await clusterRides(fastify, id, clusterIdValue);
      if(result){
        reply.status(200).send({status: true, message: "Cluster values have been updated."});
      }
      else{
        reply.status(500).send({ error: 'Unable to update cluster values' });
      }

    } catch (error) {
      console.error('Error clustering rides:', error);
      reply.status(500).send({ error: 'An error occurred while clustering rides' });
    }

    queueClusterTagUpdate(fastify, riderId, clusterIdValue);
  });

  fastify.get<ClusterActionRoute>('/cluster/setActive', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { clusterid } = request.query;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const clusterIdValue = queryInteger(clusterid);

    if (clusterIdValue === null) {
      return reply.code(400).send({ error: 'Invalid or missing clusterIdValue' });
    }

    try {
      const result = await setClusterActive(fastify, id, clusterIdValue);
      if(result){
        reply.status(200).send({status: true, message: "Cluster has been set active."});
      }
      else{
        reply.status(500).send({ error: 'Unable to set cluster active' });
      }

    } catch (error) {
      console.error('Error clustering rides:', error);
      reply.status(500).send({ error: 'An error occurred while setting a cluster active' });
    }

    queueClusterTagUpdate(fastify, riderId, clusterIdValue);
  });

  fastify.get<ClusterActionRoute>('/cluster/delete', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { clusterid } = request.query;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const clusterIdValue = queryInteger(clusterid);

    if (clusterIdValue === null) {
      return reply.code(400).send({ error: 'Invalid or missing clusterId' });
    }

    try {
      await deleteCluster(fastify, id, clusterIdValue);
      reply.status(200).send({status: true, message: "Cluster has been deleted."});
    } catch (error) {
      console.error('Error clustering rides:', error);
      reply.status(500).send({ error: 'An error occurred while deleting a cluster' });
    }
  });

  fastify.post<CentroidNameRoute>('/cluster/centroid/name', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'setClusterCentroidName',
        summary: 'Update a cluster centroid name',
        tag: 'clusters',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['clusterId', 'cluster', 'name'],
          properties: {
            clusterId: { anyOf: [{ type: 'integer' }, { type: 'string' }] },
            cluster: { type: 'integer' },
            name: { type: 'string', maxLength: 15 },
          },
        },
        properties: { status: { type: 'boolean' }, message: { type: 'string' } },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { clusterId, cluster, name } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const clusterIdValue = queryInteger(String(clusterId));

    if (clusterIdValue === null) {
      return reply.code(400).send({ error: 'Invalid or missing centroidId value' });
    }

    const clusterNumber = queryInteger(String(cluster));
    if (clusterNumber === null) {
      return reply.code(400).send({ error: 'Invalid or missing centroied number' });
    }

    if (typeof(name) !== 'string' || name.length > 15) {
      return reply.code(400).send({ error: 'Invalid or missing centroid name' });
    }

    try {
      const result = await setClusterCentroidName(fastify, id, clusterIdValue, clusterNumber, name);
      if(result){
        reply.status(200).send({status: true, message: "Centroid name has been updated."});
      }
      else{
        reply.status(500).send({ error: 'Unable to update centroid name' });
      }

    } catch (error) {
      console.error('Error updating centroid name:', error);
      reply.status(500).send({ error: 'An error occurred while updating centroid name' });
    }

    queueClusterTagUpdate(fastify, riderId, clusterIdValue);
  });

  fastify.post<CentroidColorRoute>('/cluster/centroid/color', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'setClusterCentroidColor',
        summary: 'Update a cluster centroid color',
        tag: 'clusters',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['clusterId', 'cluster', 'color'],
          properties: {
            clusterId: { anyOf: [{ type: 'integer' }, { type: 'string' }] },
            cluster: { type: 'integer' },
            color: { type: 'string', maxLength: 10 },
          },
        },
        properties: { status: { type: 'boolean' }, message: { type: 'string' } },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { clusterId, cluster, color } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const clusterIdValue = queryInteger(String(clusterId));

    if (clusterIdValue === null) {
      return reply.code(400).send({ error: 'Invalid or missing centroidId value' });
    }

    const clusterNumber = queryInteger(String(cluster));
    if (clusterNumber === null) {
      return reply.code(400).send({ error: 'Invalid or missing centroied number' });
    }

    if (typeof(color) !== 'string' || color.length > 10) {
      return reply.code(400).send({ error: 'Invalid or missing centroid color' });
    }

    try {
      const result = await setClusterCentroidColor(fastify, id, clusterIdValue, clusterNumber, color);
      if(result){
        reply.status(200).send({status: true, message: "Centroid color has been updated."});
      }
      else{
        reply.status(500).send({ error: 'Unable to update centroid color' });
      }

    } catch (error) {
      console.error('Error updating centroid name:', error);
      reply.status(500).send({ error: 'An error occurred while updating centroid color' });
    }

    queueClusterTagUpdate(fastify, riderId, clusterIdValue);
  });

  fastify.get<CentroidListRoute>('/cluster/allClusterCentroids', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getAllClusterCentroids',
        summary: 'Get all cluster centroids',
        tag: 'clusters',
        properties: centroidDefinitionProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getClusterCentroidDefinitions(fastify, id);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get<SelectorListRoute>('/cluster/distinctClusterCentroids', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getDistinctClusterCentroids',
        summary: 'Get cluster selectors',
        tag: 'clusters',
        properties: {
          clusterid: { type: 'integer' },
          startyear: { type: 'integer' },
          endyear: { type: 'integer' },
          active: { type: 'boolean' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getDistinctClusterCentroids(fastify, id);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get<DefinitionRoute>('/cluster/getClusterDefinition', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'getClusterDefinition',
        summary: 'Get a cluster definition',
        tag: 'clusters',
        properties: clusterDefinitionProperties,
        allowEmptyArray: true,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { clusterId } = request.query;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const clusterIdValue = queryInteger(clusterId);

    if (clusterIdValue === null) {
      return reply.code(400).send({ error: 'Invalid or missing clusterIdValue' });
    }

    try {
      const result = await getClusterDefinition(fastify, id, clusterIdValue);

      if (!Array.isArray(result) || result.length === 0) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result[0]);
    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: `Database error: ${errorMessage(err)}` });
    }
  });

  fastify.get<DefinitionListRoute>('/cluster/getAllClusterDefinitions', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getAllClusterDefinitions',
        summary: 'Get all cluster definitions',
        tag: 'clusters',
        properties: clusterDefinitionProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getAllClusterDefinitions(fastify, id);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      console.error('Database error:', err);
      return reply.code(500).send({ error: `Database error: ${errorMessage(err)}` });
    }
  });

  fastify.post<DefinitionWriteRoute>('/cluster/update', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'updateClusterDefinition',
        summary: 'Add or update a cluster definition',
        tag: 'clusters',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['clusterId', 'startyear', 'endyear', 'clustercount', 'fields', 'active'],
          properties: {
            clusterId: { type: 'integer' },
            startyear: { type: 'integer' },
            endyear: { type: 'integer' },
            clustercount: { type: 'integer', minimum: 0 },
            fields: { type: 'string' },
            active: { type: 'boolean' },
          },
        },
        properties: { status: { type: 'boolean' }, message: { type: 'string' } },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { clusterId, startyear, endyear, clustercount, fields, active } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const clusterIdValue = clusterId === undefined ? -1 : Number.parseInt(String(clusterId), 10);

    if (isNaN(clusterIdValue)) {
      return reply.code(400).send({ error: 'Invalid or missing clusterId value' });
    }

    const start = Number.parseInt(String(startyear), 10);
    if (isNaN(start)) {
      return reply.code(400).send({ error: 'Invalid or missing start year' });
    }

    const end = Number.parseInt(String(endyear), 10);
    if (isNaN(end)) {
      return reply.code(400).send({ error: 'Invalid or missing end year' });
    }

    const count = Number.parseInt(String(clustercount), 10);
    if (isNaN(count)) {
      return reply.code(400).send({ error: 'Invalid or missing cluster count' });
    }

    if (typeof(fields) !== 'string') {
      return reply.code(400).send({ error: 'Invalid or missing fields value' });
    }

    if (typeof(active) !== 'boolean') {
      return reply.code(400).send({ error: 'Invalid or active flag' });
    }

    try {
      const result = await upsertCluster(fastify, riderId, clusterIdValue, start, end, count, fields, active);
      if(result){
        reply.status(200).send({status: true, message: "Cluster has been created or updated."});
      }
      else{
        reply.status(500).send({ error: 'Unable to update cluster' });
      }

    } catch (error) {
      console.error('Error creating or updating cluster:', error);
      reply.status(500).send({ error: 'An error occurred while creating or update the cluster' });
    }
  });
}

module.exports = clusterRoutes;
