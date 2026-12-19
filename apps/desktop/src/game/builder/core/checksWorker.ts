/**
 * The Problem Setter's checks worker: a module Web Worker (the game build's worker.format is "es"). It only boots:
 * the handler lives in checks.ts and is installed synchronously, so no message is lost.
 */
import { installChecksWorker, type ChecksWorkerScope } from "./checks";

installChecksWorker(self as unknown as ChecksWorkerScope);
