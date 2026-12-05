import { kernel } from "../../lib/bridge";
import { CommandError, type CommandSpec } from "../types";
import { parseArgs, requireArgs, resolve, table } from "./util";

interface UserRecord {
  name: string;
  uid: number;
  groups: string[];
  home: string;
  shell: string;
  passwordHash: string | null;
  passwordSalt: string | null;
}

interface UserFile {
  schema: number;
  users: UserRecord[];
}

const USERS_PATH = "/etc/users.json";

async function loadUsers(): Promise<UserFile> {
  try {
    const raw = JSON.parse(await kernel.read(USERS_PATH)) as Partial<UserFile>;
    return {
      schema: 1,
      users: Array.isArray(raw.users)
        ? raw.users.filter((user): user is UserRecord => Boolean(user && typeof user.name === "string"))
        : [],
    };
  } catch {
    return { schema: 1, users: [] };
  }
}

async function saveUsers(file: UserFile): Promise<void> {
  await kernel.writeAtomic(USERS_PATH, JSON.stringify(file, null, 2) + "\n");
}

export const userCommands: CommandSpec[] = [
  {
    name: "user whoami",
    domain: "user",
    aliases: ["whoami"],
    summary: "Print the active Cosmos user.",
    usage: "user whoami",
    run(ctx) {
      ctx.write(ctx.shell.options.user);
    },
  },
  {
    name: "user list",
    domain: "user",
    aliases: ["users"],
    summary: "List Cosmos accounts.",
    usage: "user list",
    detail: "Accounts are sandbox labels stored in /etc/users.json; they do not grant host privileges.",
    async run(ctx) {
      const file = await loadUsers();
      if (file.users.length === 0) {
        ctx.dim("no accounts");
        return;
      }
      const rows = file.users.map((user) => [
        user.name,
        String(user.uid),
        user.groups.join(","),
        user.home,
        user.shell,
        user.passwordHash ? "set" : "none",
      ]);
      ctx.write(table(["NAME", "UID", "GROUPS", "HOME", "SHELL", "PASSWORD"], rows));
    },
  },
  {
    name: "user show",
    domain: "user",
    summary: "Show one account.",
    usage: "user show <name>",
    async run(ctx) {
      requireArgs(ctx, 1, "user show <name>");
      const file = await loadUsers();
      const user = file.users.find((entry) => entry.name === ctx.argv[0]);
      if (!user) throw new CommandError(`no such user: ${ctx.argv[0]}`);
      const rows = [
        ["name", user.name],
        ["uid", String(user.uid)],
        ["groups", user.groups.join(", ")],
        ["home", user.home],
        ["shell", user.shell],
        ["password", user.passwordHash ? "set" : "not set"],
      ];
      ctx.write(table(["FIELD", "VALUE"], rows));
    },
  },
  {
    name: "user add",
    domain: "user",
    summary: "Add a sandbox account.",
    usage: "user add <name> [--groups a,b] [--home /home/name]",
    detail:
      "Creates the account and its home directory inside the VFS. Cosmos has no login gate, so this is an identity label for files and future app permissions — not host authentication.",
    async run(ctx) {
      const { values, args } = parseArgs(ctx.argv, ["groups", "home", "uid"]);
      requireArgs(ctx, 1, "user add <name> [--groups a,b] [--home /home/name]");
      const name = args[0]!;
      if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(name)) {
        throw new CommandError("user names must be 1-32 chars: a-z, 0-9, _ or - and start with a letter or _", 2);
      }
      const file = await loadUsers();
      if (file.users.some((user) => user.name === name)) {
        throw new CommandError(`user ${name} already exists`);
      }
      const uid = values.has("uid")
        ? Number(values.get("uid"))
        : Math.max(1000, ...file.users.map((user) => user.uid)) + 1;
      if (!Number.isInteger(uid) || uid < 1000 || uid > 60000) {
        throw new CommandError("uid must be an integer between 1000 and 60000", 2);
      }
      const home = resolve(ctx, values.get("home") ?? `/home/${name}`);
      const groups = (values.get("groups") ?? "cosmos")
        .split(",")
        .map((group) => group.trim())
        .filter(Boolean);
      file.users.push({
        name,
        uid,
        groups,
        home,
        shell: "/bin/csh",
        passwordHash: null,
        passwordSalt: null,
      });
      await saveUsers(file);
      await kernel.mkdir(home);
      ctx.ok(`${name}: uid ${uid} · home ${home}`);
      ctx.dim("account created; no password login exists in this build");
    },
  },
  {
    name: "user remove",
    domain: "user",
    aliases: ["userdel"],
    summary: "Remove a sandbox account.",
    usage: "user remove <name> [--purge --yes]",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      requireArgs(ctx, 1, "user remove <name> [--purge --yes]");
      const name = args[0]!;
      if (name === "cosmos") throw new CommandError("the primary cosmos account cannot be removed");
      const file = await loadUsers();
      const user = file.users.find((entry) => entry.name === name);
      if (!user) throw new CommandError(`no such user: ${name}`);
      file.users = file.users.filter((entry) => entry.name !== name);
      await saveUsers(file);
      if (flags.has("purge")) {
        if (!flags.has("yes")) {
          ctx.warn(`account removed; home ${user.home} kept. Re-run with --purge --yes to delete it.`);
          return;
        }
        await kernel.remove(user.home, true);
        ctx.ok(`${name}: account and home removed`);
        return;
      }
      ctx.ok(`${name}: account removed; home kept at ${user.home}`);
    },
  },
  {
    name: "user session",
    domain: "user",
    summary: "Show the current session details.",
    usage: "user session",
    run(ctx) {
      ctx.write(`user      ${ctx.shell.options.user}`);
      ctx.write(`host      ${ctx.shell.options.hostname}`);
      ctx.write(`mode      ${ctx.shell.options.mode}`);
      ctx.write(`tty       /dev/console`);
      ctx.write(`init      Spacenite (${ctx.shell.options.spacenite.phase})`);
      ctx.dim("single-session build: the session ends at logout; no parallel VTs");
    },
  },
  {
    name: "user passwd",
    domain: "user",
    aliases: ["passwd"],
    summary: "Not implemented: no password authentication exists.",
    usage: "user passwd",
    run() {
      throw new CommandError(
        "password authentication is not implemented. Cosmos boots straight into a single cosmos session; faking a password prompt would not protect anything.",
        1,
      );
    },
  },
];
