const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const backendDir = path.resolve(__dirname, '../..');
const scratchRoot = require('node:os').tmpdir();
const testDir = fs.mkdtempSync(path.join(scratchRoot, 'litabase-dotenv-'));

function runNode(code, env = {}) {
  return spawnSync(process.execPath, ['-e', code], {
    cwd: testDir,
    encoding: 'utf8',
    env: { ...process.env, ...env, NODE_ENV: 'test' },
  });
}

afterAll(() => fs.rmSync(testDir, { recursive: true, force: true }));

test('dotenv 17 leaves inherited environment values untouched during app startup', () => {
  fs.writeFileSync(path.join(testDir, '.env'), 'DOTENV_TEST_VALUE=from-file\n');
  const result = runNode(`
    process.env.DOTENV_TEST_VALUE = 'from-parent';
    process.env.FRONTEND_URL = 'https://parent.example.test';
    require(${JSON.stringify(path.join(backendDir, 'src/app.js'))});
    process.stdout.write(JSON.stringify({ value: process.env.DOTENV_TEST_VALUE, frontend: process.env.FRONTEND_URL }));
  `);

  expect(result.status).toBe(0);
  expect(result.stdout).toBe(JSON.stringify({ value: 'from-parent', frontend: 'https://parent.example.test' }));
  expect(result.stderr).toBe('');
});

test('the migration entrypoint keeps explicit environment precedence and suppresses dotenv diagnostics', () => {
  fs.writeFileSync(path.join(testDir, '.env'), 'DATABASE_URL=postgresql://from-file.invalid/db\n');
  const dbEntry = path.join(backendDir, 'src/db/index.js');
  const code = `
    const dotenv = require(${JSON.stringify(require.resolve('dotenv'))});
    const config = dotenv.config.bind(dotenv);
    dotenv.config = options => config({ ...options, path: process.env.TEST_DOTENV_PATH });
    const db = require(${JSON.stringify(dbEntry)});
    db.migrate = async () => {
      process.stdout.write(JSON.stringify({ url: process.env.DATABASE_URL }));
    };
    require(${JSON.stringify(path.join(backendDir, 'src/db/migrate.js'))});
  `;
  const result = runNode(code, {
    DATABASE_URL: 'postgresql://from-parent.invalid/db',
    TEST_DOTENV_PATH: path.join(testDir, '.env'),
  });

  if (result.status !== 0) throw new Error(`migration child failed: ${result.stderr}`);
  expect(result.stdout + result.stderr).toContain(JSON.stringify({ url: 'postgresql://from-parent.invalid/db' }));
  expect(result.stdout).toContain('Migration complete.');
  expect(result.stderr).toBe('');
});
