#!/usr/bin/env node

const http = require('node:http');
const readline = require('node:readline');

function promptUsername() {
  const terminal = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    terminal.question('Username: ', (username) => {
      terminal.close();
      resolve(username);
    });
  });
}

function promptPassword() {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    return Promise.reject(new Error('Run this script from a terminal.'));
  }

  readline.emitKeypressEvents(input);
  input.setRawMode(true);
  input.resume();
  process.stdout.write('Password: ');

  return new Promise((resolve, reject) => {
    let password = '';

    const finish = (error) => {
      input.off('keypress', onKeypress);
      input.setRawMode(false);
      process.stdout.write('\n');
      if (error) {
        reject(error);
      } else {
        resolve(password);
      }
    };

    const onKeypress = (character, key = {}) => {
      if (key.ctrl && key.name === 'c') {
        finish(new Error('Login cancelled.'));
      } else if (key.name === 'return' || key.name === 'enter') {
        finish();
      } else if (key.name === 'backspace') {
        password = password.slice(0, -1);
      } else if (!key.ctrl && !key.meta && character) {
        password += character;
      }
    };

    input.on('keypress', onKeypress);
  });
}

function login(username, password) {
  const body = JSON.stringify({ username, password });

  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: '127.0.0.1',
        port: 8080,
        path: '/riders/login',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (response) => {
        let responseBody = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          responseBody += chunk;
        });
        response.on('end', () => {
          let result;
          try {
            result = JSON.parse(responseBody);
          } catch {
            reject(new Error(`API returned invalid JSON (HTTP ${response.statusCode}).`));
            return;
          }

          if (response.statusCode < 200 || response.statusCode >= 300) {
            reject(new Error(result.error || `Login failed (HTTP ${response.statusCode}).`));
            return;
          }

          if (!result.token) {
            reject(new Error('The API response did not contain a token.'));
            return;
          }

          resolve(result.token);
        });
      }
    );

    request.on('error', reject);
    request.end(body);
  });
}

async function main() {
  const username = await promptUsername();
  const password = await promptPassword();
  const token = await login(username, password);
  console.log(token);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
