module.exports = {
  apps: [
    {
      name: 'crm-be-gis-test',
      script: 'dist/main.js',
      instances: 1,
      env: {
        NODE_ENV: 'development',
        PORT: 3001,
        DATABASE_NAME: 'gis_test_data',
      },
    },
  ],
}
