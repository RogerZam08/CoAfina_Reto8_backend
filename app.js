'use strict';

const { createApp, startServer } = require('./lib/create-app');

if (require.main === module) {
  module.exports = undefined;
  startServer();
} else {
  module.exports = {
    app: createApp(),
    createApp,
    startServer,
  };
}
