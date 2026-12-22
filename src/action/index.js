import { run } from './main.js';

run({ env: process.env })
  .then(({ exitCode }) => { process.exitCode = exitCode; })
  .catch((e) => {
    console.log(`::error::Repofill had an unexpected problem: ${String(e.message).replace(/\n/g, ' ')}`);
    console.log(e.stack);
    process.exitCode = 1;
  });
