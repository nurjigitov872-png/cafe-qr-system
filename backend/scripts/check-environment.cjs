// Validation only: never import a database client or external transport.
const { diagnostic } = require("../src/config/environmentDiagnostic");
try {
  const { initializeEnvironment } = require("../src/config/environment");
  const config = initializeEnvironment();
  console.log("Backend configuration accepted for " + config.appEnv + ". No connections opened.");
} catch (error) {
  console.error(diagnostic(error));
  process.exitCode = 1;
}
