process.env['NODE_ENV'] = 'test';
process.env['PORT'] = '4001';
process.env['API_PREFIX'] = '/api/v1';
process.env['APP_URL'] = 'http://localhost:4001';
process.env['DATABASE_URL'] = 'postgresql://ishaara:test_password@localhost:5432/ishaara_test';
process.env['REDIS_URL'] = 'redis://localhost:6379/1';
process.env['BETTER_AUTH_SECRET'] = 'test-only-secret-key-at-least-32-characters-long';
process.env['BETTER_AUTH_URL'] = 'http://localhost:4001';
process.env['SMS_PROVIDER'] = 'console-dev';
process.env['LOG_LEVEL'] = 'silent';
process.env['CORS_ALLOWED_ORIGINS'] = 'http://localhost:3000';

