import { exec } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/** ESM-safe __dirname (frontend/package.json sets "type": "module"). */
const __dirname = dirname(fileURLToPath(import.meta.url));

const execAsync = promisify(exec);
const SASL_FLAGS = '-X user=e2euser -X pass=very-secret -X sasl.mechanism=SCRAM-SHA-256';

/**
 * Get the Redpanda container ID from testcontainers state file
 * @param variantName - The test variant name (e.g., 'console', 'console-enterprise')
 * @returns Container ID string
 */
export function getRedpandaContainerId(variantName = 'console'): string {
  const stateFilePath = resolve(__dirname, `../.testcontainers-state-${variantName}.json`);
  const state = JSON.parse(readFileSync(stateFilePath, 'utf-8'));
  return state.redpandaId;
}

/**
 * Execute RPK command in the Redpanda container with SASL authentication
 * @param command - The RPK command to execute (without 'rpk' prefix)
 * @param variantName - The test variant name (e.g., 'console', 'console-enterprise')
 * @returns Command stdout
 */
export async function execRpk(command: string, variantName = 'console'): Promise<string> {
  const containerId = getRedpandaContainerId(variantName);
  const rpkCommand = `docker exec ${containerId} rpk ${command} ${SASL_FLAGS}`;
  const { stdout } = await execAsync(rpkCommand);
  return stdout;
}

/**
 * Produce one record to a specific partition. `rpk topic produce` reads stdin, which needs `docker exec -i`.
 * @param value - Record value; test-controlled text without quotes
 */
export async function produceToPartition(topic: string, partition: number, value: string, variantName = 'console') {
  const containerId = getRedpandaContainerId(variantName);
  const { stdout } = await execAsync(
    `echo "${value}" | docker exec -i ${containerId} rpk topic produce ${topic} -p ${partition} ${SASL_FLAGS}`
  );
  return stdout;
}

/**
 * Execute RPK command in the Redpanda container with `stdin` as its input.
 * @param command - The RPK command to execute (without 'rpk' prefix)
 */
export async function execRpkWithStdin(command: string, stdin: string, variantName = 'console'): Promise<string> {
  const containerId = getRedpandaContainerId(variantName);
  const run = execAsync(`docker exec -i ${containerId} rpk ${command} ${SASL_FLAGS}`);
  run.child.stdin?.end(stdin);
  const { stdout } = await run;
  return stdout;
}
