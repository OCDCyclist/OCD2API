import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const bcrypt: {
  hash(value: string, rounds: number): Promise<string>;
  compare(value: string, hash: string): Promise<boolean>;
} = require('bcrypt');
const { objectContract } = require('../contracts/api-schemas');

type RegisterRequest =
  operations['registerRider']['requestBody']['content']['application/json'];
type RegisterResponse =
  operations['registerRider']['responses'][201]['content']['application/json'];
type LoginRequest =
  operations['loginRider']['requestBody']['content']['application/json'];
type LoginResponse =
  operations['loginRider']['responses'][200]['content']['application/json'];
type PasswordRequest =
  operations['changeRiderPassword']['requestBody']['content']['application/json'];
type PasswordResponse =
  operations['changeRiderPassword']['responses'][200]['content']['application/json'];
type ErrorResponse = { error: string };

type RiderIdRow = { riderid: number };
type RiderCredentialRow = {
  riderid: number;
  username: string;
  password: string;
};
type RegisterRoute = {
  Body: RegisterRequest;
  Reply: RegisterResponse | ErrorResponse;
};
type LoginRoute = {
  Body: LoginRequest;
  Reply: LoginResponse | ErrorResponse;
};
type PasswordRoute = {
  Params: { riderId: string };
  Body: PasswordRequest;
  Reply: PasswordResponse | ErrorResponse;
};

async function ridersRoutes(fastify: FastifyInstance) {
  fastify.post<RegisterRoute>('/riders/register', {
    config: {
      openapi: objectContract({
        operationId: 'registerRider',
        summary: 'Register a rider',
        tag: 'authentication',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['username', 'email', 'password'],
          properties: {
            username: { type: 'string', minLength: 6 },
            email: { type: 'string', minLength: 6 },
            password: { type: 'string', minLength: 8 },
          },
        },
        responseCode: 201,
        properties: {
          riderid: { type: 'integer' },
          username: { type: 'string' },
          email: { type: 'string' },
        },
      }),
    },
  }, async (request, reply) => {
    const { username, email, password } = request.body;

    if (!username || !email || !password) {
      return reply.code(400).send({ error: 'valid usermame, email, and password are required' });
    }
    if (typeof username !== 'string' || username.trim().length <= 5) {
      return reply.code(400).send({ error: 'user name must be longer than five characters.' });
    }
    if (typeof email !== 'string' || email.trim().length <= 5) {
      return reply.code(400).send({ error: 'email must be longer than five characters.' });
    }
    if (typeof password !== 'string' || password.trim().length <= 7) {
      return reply.code(400).send({ error: 'password must be longer than seven characters.' });
    }

    try {
      const checkExistsResult = await fastify.pg.query<RiderIdRow>(`
        SELECT riderid
        FROM riders
        WHERE lower(username) = lower($1)
        OR lower(email) = lower($2)
      `, [
        username.trim(),
        email.trim(),
      ]);

      if (checkExistsResult.rows.length !== 0) {
        return reply.code(400).send({
          error: 'Rider with this username or email address already exists',
        });
      }

      const hashedPassword = await bcrypt.hash(password.trim(), 10);
      const result = await fastify.pg.query<RegisterResponse>(`
        INSERT INTO riders (username, email, password, lastactivitydate, creationdate)
        VALUES ($1, $2, $3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        RETURNING riderid, username, email;
      `, [
        username.trim(),
        email.trim(),
        hashedPassword,
      ]);

      return reply.code(201).send(result.rows[0]);
    } catch (err) {
      request.log.error({ err: err }, 'Database error registering user:');
      return reply.code(500).send({ error: 'Database error registring user:' });
    }
  });

  fastify.post<LoginRoute>('/riders/login', {
    config: {
      openapi: {
        tags: ['authentication'],
        operationId: 'loginRider',
        summary: 'Log in a rider',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['username', 'password'],
          properties: {
            username: { type: 'string' },
            password: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            additionalProperties: false,
            required: ['message', 'token'],
            properties: {
              message: { type: 'string' },
              token: { type: 'string' },
            },
          },
          400: { type: 'object', properties: { error: { type: 'string' } } },
          401: { type: 'object', properties: { error: { type: 'string' } } },
          500: { type: 'object', properties: { error: { type: 'string' } } },
        },
      },
    },
  }, async (request, reply) => {
    const { username, password } = request.body;
    if (!username || !password) {
      return reply.code(400).send({ error: 'Username and password are required' });
    }

    try {
      const checkExistsResult = await fastify.pg.query<RiderCredentialRow>(
        'SELECT riderid, username, password FROM riders WHERE username = $1',
        [username],
      );

      if (checkExistsResult.rows.length === 0) {
        return reply.code(401).send({ error: 'Invalid username or password' });
      }

      const user = checkExistsResult.rows[0];
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        return reply.code(401).send({ error: 'Invalid username or password' });
      }

      const token = fastify.jwt.sign(
        { riderId: user.riderid, username: user.username },
        { expiresIn: '72h' },
      );
      return reply.send({ message: 'Login successful', token });
    } catch (err) {
      request.log.error({ err: err }, 'Database error logging in user:');
      return reply.code(500).send({ error: 'Database error logging in user' });
    }
  });

  fastify.put<PasswordRoute>('/riders/:riderId/password', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: {
        tags: ['authentication'],
        operationId: 'changeRiderPassword',
        summary: 'Change a rider password',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['riderId'],
          properties: { riderId: { type: 'string' } },
        },
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['oldPassword', 'newPassword'],
          properties: {
            oldPassword: { type: 'string' },
            newPassword: { type: 'string', minLength: 8 },
          },
        },
        response: {
          200: {
            type: 'object',
            required: ['message'],
            properties: { message: { type: 'string' } },
          },
          400: { type: 'object', properties: { error: { type: 'string' } } },
          401: { type: 'object', properties: { error: { type: 'string' } } },
          500: { type: 'object', properties: { error: { type: 'string' } } },
        },
      },
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { oldPassword, newPassword } = request.body;

    if (!oldPassword || !newPassword) {
      return reply.code(400).send({ error: 'Old and new passwords are required' });
    }
    if (typeof oldPassword !== 'string' || typeof newPassword !== 'string') {
      return reply.code(400).send({ error: 'Username or password are not valid' });
    }
    if (newPassword.trim().length <= 7) {
      return reply.code(400).send({ error: 'new password must be longer than seven characters.' });
    }
    if (newPassword === oldPassword) {
      return reply.code(400).send({ error: 'new password must not be the same as the old password' });
    }

    try {
      const checkExistsResult = await fastify.pg.query<RiderCredentialRow>(
        'SELECT riderid, username, password FROM riders WHERE riderId = $1',
        [riderId],
      );

      if (checkExistsResult.rows.length === 0) {
        return reply.code(401).send({ error: 'Unable to retrieve rider information' });
      }

      const user = checkExistsResult.rows[0];
      const isMatch = await bcrypt.compare(oldPassword, user.password);
      if (!isMatch) {
        return reply.code(401).send({ error: 'Invalid old password' });
      }

      const hashedNewPassword = await bcrypt.hash(newPassword.trim(), 10);
      const result = await fastify.pg.query<RiderIdRow>(`
        UPDATE riders
        SET
          password = $1,
          lastactivitydate = CURRENT_TIMESTAMP
        WHERE riderid = $2
        RETURNING riderid;
      `, [hashedNewPassword, riderId]);

      if (result.rows.length > 0) {
        return reply.send({ message: 'Password updated successfully' });
      }
      return reply.send({ message: 'Unable to update password' });
    } catch (err) {
      request.log.error({ err: err }, 'Database error updating user password:');
      return reply.code(500).send({ error: 'Database error updating user password' });
    }
  });
}

module.exports = ridersRoutes;
