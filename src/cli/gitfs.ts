#!/usr/bin/env -S node --experimental-strip-types
import { runCli } from "./app.ts";

const exitCode = await runCli({ argv: process.argv.slice(2) });
process.exitCode = exitCode;
