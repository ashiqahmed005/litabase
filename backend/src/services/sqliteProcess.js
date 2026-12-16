const { fork } = require('node:child_process');
const { AppError } = require('../errors/AppError');

function runSqlite(connection, sql, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = fork(require.resolve('./sqliteWorker'), [], {
      execArgv: ['--max-old-space-size=96'], env: {}, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      serialization: 'advanced',
    });
    let response;
    const stop = () => child.kill('SIGKILL');
    signal.addEventListener('abort', stop, { once: true });
    child.once('message', data => { response = data; });
    child.once('error', error => {
      signal.removeEventListener('abort', stop);
      stop();
      reject(error);
    });
    child.once('exit', () => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) return reject(signal.reason);
      if (!response) return reject(new AppError('SQLite worker stopped', 503));
      if (response.error) return reject(new AppError(response.error, response.status));
      resolve(response.result);
    });
    child.send({ file: connection.database_name, sql });
  });
}

module.exports = { runSqlite };
