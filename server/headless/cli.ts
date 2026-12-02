import { readFile } from "node:fs/promises";
import { stdin } from "node:process";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  inspectAction,
  runAction,
  saveAction,
  searchActions,
  testAction,
} from "./actions";
import {
  checkPackageUpdates,
  packageDocs,
  readPackagePins,
  searchPackages,
  usePackage,
} from "./packages";
import { loadHeadlessRuntime } from "./runtime";

const groupSchema = z.enum(["package", "session", "run", "action"]);
type Group = z.infer<typeof groupSchema>;

const usage = {
  package: `orgsdk package search "job to do"
orgsdk package use PACKAGE EXACT_VERSION
orgsdk package docs PACKAGE [VERSION]
orgsdk package updates [PACKAGE]

Read docs for the selected version. Checking for newer releases leaves the pin in place.`,
  session: `orgsdk session open NAME [--action NAME@VERSION]
orgsdk session inspect NAME
orgsdk session close NAME

A named session keeps its TypeScript bindings and package state between CLI calls.
Close the session to release its worker and browser.`,
  run: `orgsdk run [--session NAME] [--input JSON] [--file FILE]

Read TypeScript from FILE or standard input. Return a value to include it in the JSON result.
With a session, inspect the cell, its diagnostics and events with orgsdk session inspect NAME.`,
  action: `orgsdk action save DEFINITION.json
orgsdk action search ["purpose"]
orgsdk action inspect NAME@VERSION
orgsdk action test NAME@VERSION
orgsdk action run NAME@VERSION [--session NAME] [--input JSON]

Save validates the source and runs its tests before recording a version.
Inspect returns the source, interface, tests and package pins.
See docs/headless.md in the CLI package for a complete action definition.`,
};

const subcommands = {
  package: ["search", "use", "docs", "updates"],
  session: ["open", "inspect", "close"],
  action: ["save", "search", "inspect", "test", "run"],
};

class UsageError extends Error {}
const inputs = z.record(z.string(), z.unknown());

function argumentsFor(args: string[], flags: string[], min: number, max = min) {
  const options = Object.fromEntries(
    flags.map((key) => [key, { type: "string" as const }]),
  );
  try {
    const result = parseArgs({
      args,
      options,
      strict: true,
      allowPositionals: true,
      tokens: true,
    });
    const seen = new Set<string>();
    for (const token of result.tokens) {
      if (token.kind !== "option") {
        continue;
      }
      if (seen.has(token.name)) {
        throw new UsageError(`Pass --${token.name} only once.`);
      }
      if (!token.value?.trim()) {
        throw new UsageError(`Provide a nonempty value for --${token.name}.`);
      }
      seen.add(token.name);
    }
    if (result.positionals.some((value) => !value.trim())) {
      throw new UsageError("Expected a nonempty positional argument.");
    }
    if (result.positionals.length < min || result.positionals.length > max) {
      throw new UsageError("Wrong number of positional arguments.");
    }
    return result;
  } catch (error) {
    throw new UsageError(
      error instanceof Error ? error.message : "Invalid arguments.",
    );
  }
}

function argument(values: string[], index = 0) {
  const value = values[index];
  if (!value) {
    throw new UsageError("Expected a nonempty argument.");
  }
  return value;
}

function inputValue(value: string | undefined) {
  try {
    return inputs.parse(JSON.parse(value ?? "{}"));
  } catch {
    throw new UsageError("--input must be a JSON object.");
  }
}

async function packages(project: string, command: string, args: string[]) {
  switch (command) {
    case "search":
      return searchPackages(argument(argumentsFor(args, [], 1).positionals));
    case "use": {
      const { positionals } = argumentsFor(args, [], 2);
      return usePackage(
        project,
        argument(positionals),
        argument(positionals, 1),
      );
    }
    case "docs": {
      const { positionals } = argumentsFor(args, [], 1, 2);
      return packageDocs(project, argument(positionals), positionals[1]);
    }
    case "updates":
      return checkPackageUpdates(
        project,
        argumentsFor(args, [], 0, 1).positionals[0],
      );
    default:
      throw new UsageError("Unknown package command.");
  }
}

async function sessions(project: string, command: string, args: string[]) {
  const { positionals, values } = argumentsFor(
    args,
    command === "open" ? ["action"] : [],
    1,
  );
  const name = argument(positionals);
  const runtime = await loadHeadlessRuntime();
  switch (command) {
    case "open":
      return runtime.openSession(
        project,
        name,
        values.action
          ? (await inspectAction(project, values.action)).packages
          : await readPackagePins(project),
      );
    case "inspect":
      return runtime.inspectSession(project, name);
    case "close":
      return runtime.closeSession(project, name);
    default:
      throw new UsageError("Unknown session command.");
  }
}

async function run(project: string, args: string[]) {
  const { values } = argumentsFor(args, ["session", "file", "input"], 0);
  const inputs = inputValue(values.input);
  if (!values.file && stdin.isTTY) {
    throw new UsageError(
      "Pipe TypeScript to orgsdk run or supply --file FILE.",
    );
  }
  const source = values.file
    ? await readFile(values.file, "utf8")
    : await text(stdin);
  if (!source.trim()) {
    throw new UsageError(
      "Supply nonempty TypeScript through --file or standard input.",
    );
  }
  const runtime = await loadHeadlessRuntime();
  const reply = await runtime.executeCode(project, {
    source,
    inputs,
    ...(values.session
      ? { session: values.session }
      : { packages: await readPackagePins(project) }),
  });
  return { ...reply, passed: reply.cell.status === "succeeded" };
}

async function actions(project: string, command: string, args: string[]) {
  if (command === "search") {
    return searchActions(project, argumentsFor(args, [], 0, 1).positionals[0]);
  }
  const { positionals, values } = argumentsFor(
    args,
    command === "run" ? ["session", "input"] : [],
    1,
  );
  const reference = argument(positionals);
  switch (command) {
    case "inspect":
      return inspectAction(project, reference);
    case "save":
      return saveAction(project, reference);
    case "test":
      return testAction(project, reference);
    case "run":
      return runAction(
        project,
        reference,
        inputValue(values.input),
        values.session,
      );
    default:
      throw new UsageError("Unknown action command.");
  }
}

async function dispatch(group: Group, args: string[]) {
  const project = process.cwd();
  if (group === "run") {
    return run(project, args);
  }
  const [command = "", ...rest] = args;
  const handlers = { package: packages, session: sessions, action: actions };
  return handlers[group](project, command, rest);
}

export async function headless(argv: string[]) {
  const group = groupSchema.parse(argv[0]);
  const args = argv.slice(1);
  const isHelp = (value: string | undefined) =>
    value === "--help" || value === "-h";
  try {
    if (
      group !== "run" &&
      args[0] !== undefined &&
      !isHelp(args[0]) &&
      !subcommands[group].includes(args[0])
    ) {
      throw new UsageError(`Unknown ${group} command '${args[0]}'.`);
    }
    if (
      (group !== "run" && args.length === 0) ||
      (args.length === 1 && isHelp(args[0])) ||
      (group !== "run" &&
        args.length === 2 &&
        !isHelp(args[0]) &&
        isHelp(args[1]))
    ) {
      console.log(
        usage[group] +
          "\n\nRun from the project directory. Commands print JSON. Exit 1 means execution failed, exit 2 means invalid command usage.",
      );
      return 0;
    }
    if (isHelp(args[0])) {
      throw new UsageError(
        "Pass --help on its own or immediately after a command.",
      );
    }
    const result = await dispatch(group, args);
    console.log(JSON.stringify(result));
    return result &&
      typeof result === "object" &&
      "passed" in result &&
      result.passed === false
      ? 1
      : 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Command failed.";
    console.error(
      JSON.stringify({
        error: message,
        ...(error instanceof UsageError ? { usage: usage[group] } : {}),
      }),
    );
    return error instanceof UsageError ? 2 : 1;
  }
}
