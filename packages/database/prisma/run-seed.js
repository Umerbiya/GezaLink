"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// ../../node_modules/.pnpm/dotenv@16.6.1/node_modules/dotenv/package.json
var require_package = __commonJS({
  "../../node_modules/.pnpm/dotenv@16.6.1/node_modules/dotenv/package.json"(exports2, module2) {
    module2.exports = {
      name: "dotenv",
      version: "16.6.1",
      description: "Loads environment variables from .env file",
      main: "lib/main.js",
      types: "lib/main.d.ts",
      exports: {
        ".": {
          types: "./lib/main.d.ts",
          require: "./lib/main.js",
          default: "./lib/main.js"
        },
        "./config": "./config.js",
        "./config.js": "./config.js",
        "./lib/env-options": "./lib/env-options.js",
        "./lib/env-options.js": "./lib/env-options.js",
        "./lib/cli-options": "./lib/cli-options.js",
        "./lib/cli-options.js": "./lib/cli-options.js",
        "./package.json": "./package.json"
      },
      scripts: {
        "dts-check": "tsc --project tests/types/tsconfig.json",
        lint: "standard",
        pretest: "npm run lint && npm run dts-check",
        test: "tap run --allow-empty-coverage --disable-coverage --timeout=60000",
        "test:coverage": "tap run --show-full-coverage --timeout=60000 --coverage-report=text --coverage-report=lcov",
        prerelease: "npm test",
        release: "standard-version"
      },
      repository: {
        type: "git",
        url: "git://github.com/motdotla/dotenv.git"
      },
      homepage: "https://github.com/motdotla/dotenv#readme",
      funding: "https://dotenvx.com",
      keywords: [
        "dotenv",
        "env",
        ".env",
        "environment",
        "variables",
        "config",
        "settings"
      ],
      readmeFilename: "README.md",
      license: "BSD-2-Clause",
      devDependencies: {
        "@types/node": "^18.11.3",
        decache: "^4.6.2",
        sinon: "^14.0.1",
        standard: "^17.0.0",
        "standard-version": "^9.5.0",
        tap: "^19.2.0",
        typescript: "^4.8.4"
      },
      engines: {
        node: ">=12"
      },
      browser: {
        fs: false
      }
    };
  }
});

// ../../node_modules/.pnpm/dotenv@16.6.1/node_modules/dotenv/lib/main.js
var require_main = __commonJS({
  "../../node_modules/.pnpm/dotenv@16.6.1/node_modules/dotenv/lib/main.js"(exports2, module2) {
    var fs = require("fs");
    var path = require("path");
    var os = require("os");
    var crypto2 = require("crypto");
    var packageJson = require_package();
    var version = packageJson.version;
    var LINE = /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/mg;
    function parse(src) {
      const obj = {};
      let lines = src.toString();
      lines = lines.replace(/\r\n?/mg, "\n");
      let match;
      while ((match = LINE.exec(lines)) != null) {
        const key = match[1];
        let value = match[2] || "";
        value = value.trim();
        const maybeQuote = value[0];
        value = value.replace(/^(['"`])([\s\S]*)\1$/mg, "$2");
        if (maybeQuote === '"') {
          value = value.replace(/\\n/g, "\n");
          value = value.replace(/\\r/g, "\r");
        }
        obj[key] = value;
      }
      return obj;
    }
    function _parseVault(options) {
      options = options || {};
      const vaultPath = _vaultPath(options);
      options.path = vaultPath;
      const result = DotenvModule.configDotenv(options);
      if (!result.parsed) {
        const err = new Error(`MISSING_DATA: Cannot parse ${vaultPath} for an unknown reason`);
        err.code = "MISSING_DATA";
        throw err;
      }
      const keys = _dotenvKey(options).split(",");
      const length = keys.length;
      let decrypted;
      for (let i = 0; i < length; i++) {
        try {
          const key = keys[i].trim();
          const attrs = _instructions(result, key);
          decrypted = DotenvModule.decrypt(attrs.ciphertext, attrs.key);
          break;
        } catch (error) {
          if (i + 1 >= length) {
            throw error;
          }
        }
      }
      return DotenvModule.parse(decrypted);
    }
    function _warn(message) {
      console.log(`[dotenv@${version}][WARN] ${message}`);
    }
    function _debug(message) {
      console.log(`[dotenv@${version}][DEBUG] ${message}`);
    }
    function _log(message) {
      console.log(`[dotenv@${version}] ${message}`);
    }
    function _dotenvKey(options) {
      if (options && options.DOTENV_KEY && options.DOTENV_KEY.length > 0) {
        return options.DOTENV_KEY;
      }
      if (process.env.DOTENV_KEY && process.env.DOTENV_KEY.length > 0) {
        return process.env.DOTENV_KEY;
      }
      return "";
    }
    function _instructions(result, dotenvKey) {
      let uri;
      try {
        uri = new URL(dotenvKey);
      } catch (error) {
        if (error.code === "ERR_INVALID_URL") {
          const err = new Error("INVALID_DOTENV_KEY: Wrong format. Must be in valid uri format like dotenv://:key_1234@dotenvx.com/vault/.env.vault?environment=development");
          err.code = "INVALID_DOTENV_KEY";
          throw err;
        }
        throw error;
      }
      const key = uri.password;
      if (!key) {
        const err = new Error("INVALID_DOTENV_KEY: Missing key part");
        err.code = "INVALID_DOTENV_KEY";
        throw err;
      }
      const environment = uri.searchParams.get("environment");
      if (!environment) {
        const err = new Error("INVALID_DOTENV_KEY: Missing environment part");
        err.code = "INVALID_DOTENV_KEY";
        throw err;
      }
      const environmentKey = `DOTENV_VAULT_${environment.toUpperCase()}`;
      const ciphertext = result.parsed[environmentKey];
      if (!ciphertext) {
        const err = new Error(`NOT_FOUND_DOTENV_ENVIRONMENT: Cannot locate environment ${environmentKey} in your .env.vault file.`);
        err.code = "NOT_FOUND_DOTENV_ENVIRONMENT";
        throw err;
      }
      return { ciphertext, key };
    }
    function _vaultPath(options) {
      let possibleVaultPath = null;
      if (options && options.path && options.path.length > 0) {
        if (Array.isArray(options.path)) {
          for (const filepath of options.path) {
            if (fs.existsSync(filepath)) {
              possibleVaultPath = filepath.endsWith(".vault") ? filepath : `${filepath}.vault`;
            }
          }
        } else {
          possibleVaultPath = options.path.endsWith(".vault") ? options.path : `${options.path}.vault`;
        }
      } else {
        possibleVaultPath = path.resolve(process.cwd(), ".env.vault");
      }
      if (fs.existsSync(possibleVaultPath)) {
        return possibleVaultPath;
      }
      return null;
    }
    function _resolveHome(envPath) {
      return envPath[0] === "~" ? path.join(os.homedir(), envPath.slice(1)) : envPath;
    }
    function _configVault(options) {
      const debug = Boolean(options && options.debug);
      const quiet = options && "quiet" in options ? options.quiet : true;
      if (debug || !quiet) {
        _log("Loading env from encrypted .env.vault");
      }
      const parsed = DotenvModule._parseVault(options);
      let processEnv = process.env;
      if (options && options.processEnv != null) {
        processEnv = options.processEnv;
      }
      DotenvModule.populate(processEnv, parsed, options);
      return { parsed };
    }
    function configDotenv(options) {
      const dotenvPath = path.resolve(process.cwd(), ".env");
      let encoding = "utf8";
      const debug = Boolean(options && options.debug);
      const quiet = options && "quiet" in options ? options.quiet : true;
      if (options && options.encoding) {
        encoding = options.encoding;
      } else {
        if (debug) {
          _debug("No encoding is specified. UTF-8 is used by default");
        }
      }
      let optionPaths = [dotenvPath];
      if (options && options.path) {
        if (!Array.isArray(options.path)) {
          optionPaths = [_resolveHome(options.path)];
        } else {
          optionPaths = [];
          for (const filepath of options.path) {
            optionPaths.push(_resolveHome(filepath));
          }
        }
      }
      let lastError;
      const parsedAll = {};
      for (const path2 of optionPaths) {
        try {
          const parsed = DotenvModule.parse(fs.readFileSync(path2, { encoding }));
          DotenvModule.populate(parsedAll, parsed, options);
        } catch (e) {
          if (debug) {
            _debug(`Failed to load ${path2} ${e.message}`);
          }
          lastError = e;
        }
      }
      let processEnv = process.env;
      if (options && options.processEnv != null) {
        processEnv = options.processEnv;
      }
      DotenvModule.populate(processEnv, parsedAll, options);
      if (debug || !quiet) {
        const keysCount = Object.keys(parsedAll).length;
        const shortPaths = [];
        for (const filePath of optionPaths) {
          try {
            const relative = path.relative(process.cwd(), filePath);
            shortPaths.push(relative);
          } catch (e) {
            if (debug) {
              _debug(`Failed to load ${filePath} ${e.message}`);
            }
            lastError = e;
          }
        }
        _log(`injecting env (${keysCount}) from ${shortPaths.join(",")}`);
      }
      if (lastError) {
        return { parsed: parsedAll, error: lastError };
      } else {
        return { parsed: parsedAll };
      }
    }
    function config2(options) {
      if (_dotenvKey(options).length === 0) {
        return DotenvModule.configDotenv(options);
      }
      const vaultPath = _vaultPath(options);
      if (!vaultPath) {
        _warn(`You set DOTENV_KEY but you are missing a .env.vault file at ${vaultPath}. Did you forget to build it?`);
        return DotenvModule.configDotenv(options);
      }
      return DotenvModule._configVault(options);
    }
    function decrypt(encrypted, keyStr) {
      const key = Buffer.from(keyStr.slice(-64), "hex");
      let ciphertext = Buffer.from(encrypted, "base64");
      const nonce = ciphertext.subarray(0, 12);
      const authTag = ciphertext.subarray(-16);
      ciphertext = ciphertext.subarray(12, -16);
      try {
        const aesgcm = crypto2.createDecipheriv("aes-256-gcm", key, nonce);
        aesgcm.setAuthTag(authTag);
        return `${aesgcm.update(ciphertext)}${aesgcm.final()}`;
      } catch (error) {
        const isRange = error instanceof RangeError;
        const invalidKeyLength = error.message === "Invalid key length";
        const decryptionFailed = error.message === "Unsupported state or unable to authenticate data";
        if (isRange || invalidKeyLength) {
          const err = new Error("INVALID_DOTENV_KEY: It must be 64 characters long (or more)");
          err.code = "INVALID_DOTENV_KEY";
          throw err;
        } else if (decryptionFailed) {
          const err = new Error("DECRYPTION_FAILED: Please check your DOTENV_KEY");
          err.code = "DECRYPTION_FAILED";
          throw err;
        } else {
          throw error;
        }
      }
    }
    function populate(processEnv, parsed, options = {}) {
      const debug = Boolean(options && options.debug);
      const override = Boolean(options && options.override);
      if (typeof parsed !== "object") {
        const err = new Error("OBJECT_REQUIRED: Please check the processEnv argument being passed to populate");
        err.code = "OBJECT_REQUIRED";
        throw err;
      }
      for (const key of Object.keys(parsed)) {
        if (Object.prototype.hasOwnProperty.call(processEnv, key)) {
          if (override === true) {
            processEnv[key] = parsed[key];
          }
          if (debug) {
            if (override === true) {
              _debug(`"${key}" is already defined and WAS overwritten`);
            } else {
              _debug(`"${key}" is already defined and was NOT overwritten`);
            }
          }
        } else {
          processEnv[key] = parsed[key];
        }
      }
    }
    var DotenvModule = {
      configDotenv,
      _configVault,
      _parseVault,
      config: config2,
      decrypt,
      parse,
      populate
    };
    module2.exports.configDotenv = DotenvModule.configDotenv;
    module2.exports._configVault = DotenvModule._configVault;
    module2.exports._parseVault = DotenvModule._parseVault;
    module2.exports.config = DotenvModule.config;
    module2.exports.decrypt = DotenvModule.decrypt;
    module2.exports.parse = DotenvModule.parse;
    module2.exports.populate = DotenvModule.populate;
    module2.exports = DotenvModule;
  }
});

// src/client.ts
var client_exports = {};
__export(client_exports, {
  default: () => client_default
});
var import_client, ensurePoolerUrl, prismaClientSingleton, prisma, client_default;
var init_client = __esm({
  "src/client.ts"() {
    "use strict";
    import_client = require("@prisma/client");
    ensurePoolerUrl = () => {
      const url = process.env.DATABASE_URL;
      if (!url) return;
      if (process.env.NODE_ENV === "production") {
        if (!url.includes("pgbouncer=true") || !url.includes(":6543")) {
          throw new Error(
            "[Prisma] FATAL: DATABASE_URL must use the Supabase pgBouncer pooler (port 6543 with ?pgbouncer=true). Direct connections will exhaust the pool."
          );
        }
        if (!url.includes("connection_limit=1")) {
          console.warn(
            "[Prisma] WARNING: connection_limit=1 is missing from DATABASE_URL. Add it to prevent connection storms in serverless deployments."
          );
        }
      }
    };
    prismaClientSingleton = () => {
      if (!process.env.DATABASE_URL) {
        return new Proxy({}, {
          get: () => new Proxy({}, { get: () => () => Promise.resolve() })
        });
      }
      ensurePoolerUrl();
      return new import_client.PrismaClient({
        log: [
          { level: "error", emit: "stdout" },
          { level: "warn", emit: "stdout" }
          // Uncomment in staging to catch slow queries:
          // { level: 'query',  emit: 'stdout' },
        ]
      });
    };
    prisma = globalThis.prismaGlobal ?? prismaClientSingleton();
    client_default = prisma;
    if (process.env.NODE_ENV !== "production") {
      globalThis.prismaGlobal = prisma;
    }
  }
});

// prisma/seed.ts
var seed_exports = {};
__export(seed_exports, {
  main: () => main
});
async function main() {
  console.log("\u{1F331} Starting Marketplace Seed...");
  console.log("\u{1F9F9} Purging existing data...");
  const tables = [
    "transaction_ledger_entries",
    "payment_intents",
    "listing_transactions",
    "showing_requests",
    "leads",
    "listing_media",
    "ownership_verifications",
    "property_metadata",
    "vehicle_metadata",
    "listings",
    "salesperson_profiles",
    "profiles"
  ];
  for (const table of tables) {
    await client_default.$executeRawUnsafe(`TRUNCATE TABLE "public"."${table}" CASCADE;`);
  }
  console.log("\u{1F464} Creating Profiles...");
  const adminId = (0, import_crypto.randomUUID)();
  await client_default.profile.create({
    data: {
      id: adminId,
      full_name: "System Admin",
      phone_number: "+251911000000",
      role: "admin"
    }
  });
  const salesIds = [];
  for (let i = 1; i <= 3; i++) {
    const id = (0, import_crypto.randomUUID)();
    salesIds.push(id);
    await client_default.profile.create({
      data: {
        id,
        full_name: `Sales Agent ${i}`,
        phone_number: `+25191100001${i}`,
        role: "salesperson"
      }
    });
    await client_default.salespersonProfile.create({
      data: {
        id,
        employee_id: `EMP-${i}`
      }
    });
  }
  const brokerIds = [];
  for (let i = 1; i <= 5; i++) {
    const id = (0, import_crypto.randomUUID)();
    brokerIds.push(id);
    await client_default.profile.create({
      data: {
        id,
        full_name: `Local Broker ${i}`,
        phone_number: `+25191100002${i}`,
        role: "local_broker"
      }
    });
  }
  const clientIds = [];
  for (let i = 1; i <= 10; i++) {
    const id = (0, import_crypto.randomUUID)();
    clientIds.push(id);
    await client_default.profile.create({
      data: {
        id,
        full_name: `Client User ${i}`,
        phone_number: `+25191100003${i}`,
        role: "client"
      }
    });
  }
  console.log("\u{1F3E2} Creating Real Estate Listings...");
  const realEstateIds = [];
  const subCities = ["bole", "kazanchis", "old_airport", "cmc", "yeka"];
  for (let i = 1; i <= 10; i++) {
    const isPremium = i <= 5;
    const tier = isPremium ? "tier_2_premium" : "tier_1_free";
    const subCity = subCities[i % subCities.length];
    const listing = await client_default.listing.create({
      data: {
        title: `${isPremium ? "Luxury" : "Standard"} Apartment in ${subCity.toUpperCase()}`,
        description: `A beautifully situated apartment offering incredible value in ${subCity}. Features great amenities and nearby access to transport.`,
        price: isPremium ? 12e4 + i * 5e3 : 45e3 + i * 2e3,
        category: "real_estate",
        sub_city: subCity,
        owner_id: clientIds[i - 1],
        // The clients own these
        status: "active",
        listing_tier: tier,
        listing_source: "owner_self_listed",
        ownership_verification_status: "verified",
        is_public: true,
        activated_at: /* @__PURE__ */ new Date(),
        // Mock media
        media: {
          create: [
            {
              storage_url: `https://mock-s3-bucket.kiraylink.com/properties/${i}.jpg`,
              is_primary: true,
              upload_source: "owner_upload",
              uploaded_by_id: clientIds[i - 1]
            }
          ]
        },
        property_metadata: {
          create: {
            karta_id: `KARTA-${1e3 + i}`,
            floor_count: i % 5 + 1,
            is_furnished: isPremium,
            woreda: `Woreda ${i % 10}`,
            utilities_status: { water: true, electricity: true, internet: isPremium }
          }
        }
      }
    });
    realEstateIds.push(listing.id);
  }
  console.log("\u{1F697} Creating Vehicle Listings...");
  const vehicleIds = [];
  const makes = ["Suzuki", "Toyota", "Hyundai"];
  const models = ["Dzire", "Vitz", "Atos"];
  for (let i = 1; i <= 10; i++) {
    const isPremium = i <= 5;
    const tier = isPremium ? "tier_2_premium" : "tier_1_free";
    const subCity = subCities[(i + 2) % subCities.length];
    const make = makes[i % makes.length];
    const model = models[i % models.length];
    const listing = await client_default.listing.create({
      data: {
        title: `${make} ${model} - Perfect Condition`,
        description: `Very clean ${make} ${model}. Engine and body are intact. Excellent fuel efficiency.`,
        price: isPremium ? 35e5 + i * 1e5 : 18e5 + i * 5e4,
        category: "vehicle",
        sub_city: subCity,
        owner_id: clientIds[9 - (i - 1)],
        // reverse order clients own these
        status: "active",
        listing_tier: tier,
        listing_source: "owner_self_listed",
        ownership_verification_status: "verified",
        is_public: true,
        activated_at: /* @__PURE__ */ new Date(),
        media: {
          create: [
            {
              storage_url: `https://mock-s3-bucket.kiraylink.com/vehicles/${i}.jpg`,
              is_primary: true,
              upload_source: "owner_upload",
              uploaded_by_id: clientIds[9 - (i - 1)]
            }
          ]
        },
        vehicle_metadata: {
          create: {
            libre_id: `LIBRE-${8e3 + i}`,
            manufacture_year: 2010 + i % 12,
            transmission: isPremium ? "Automatic" : "Manual",
            engine_cc: 1e3 + i * 100,
            plate_code: `A${1e3 + i}`,
            mileage: 5e4 + i * 1e4,
            libre_verified: true
          }
        }
      }
    });
    vehicleIds.push(listing.id);
  }
  console.log("\u{1F4C5} Creating Showing Requests and Leads...");
  const allListings = [...realEstateIds, ...vehicleIds];
  const statuses = ["pending", "completed", "cancelled", "requested"];
  for (let i = 0; i < 15; i++) {
    await client_default.showingRequest.create({
      data: {
        listing_id: allListings[i],
        client_id: clientIds[i % clientIds.length],
        assigned_salesperson_id: i % 2 === 0 ? salesIds[0] : null,
        status: statuses[i % statuses.length],
        meeting_point: "Bole Medhanealem Mall"
      }
    });
  }
  for (let i = 0; i < 10; i++) {
    await client_default.lead.create({
      data: {
        listing_id: allListings[19 - i],
        prospect_name: `Interested Buyer ${i}`,
        prospect_contact: `+25192200001${i}`,
        message: "Is this still available? I would like to visit.",
        recipient_id: adminId,
        // Routing to admin for unassigned leads
        status: "new"
      }
    });
  }
  console.log("\u{1F4B0} Creating Financial Ledger Entries...");
  for (let i = 0; i < 20; i++) {
    let entryType = "commission_credit";
    let recipient = salesIds[0];
    if (i % 4 === 0) {
      entryType = "payout_debit";
      recipient = salesIds[1];
    } else if (i % 4 === 1) {
      entryType = "platform_share";
      recipient = adminId;
    } else if (i % 4 === 2) {
      entryType = "adjustment";
      recipient = brokerIds[0];
    }
    await client_default.transactionLedgerEntry.create({
      data: {
        recipient_id: recipient,
        amount: 500 + i * 150,
        entry_type: entryType,
        created_at: new Date(Date.now() - i * 1e3 * 60 * 60 * 24)
        // Spread over last 20 days
      }
    });
  }
  for (let i = 0; i < 5; i++) {
    await client_default.paymentIntent.create({
      data: {
        tx_ref: `KLYNK-SEED-${crypto.randomUUID().slice(0, 8)}`,
        listing_id: realEstateIds[i],
        provider: i % 2 === 0 ? "chapa" : "telebirr",
        status: "confirmed",
        amount: 500
      }
    });
  }
  console.log("\u2705 Seed completed successfully!");
}
var import_crypto;
var init_seed = __esm({
  "prisma/seed.ts"() {
    "use strict";
    import_crypto = require("crypto");
    init_client();
  }
});

// prisma/run-seed.ts
var import_dotenv = __toESM(require_main());
var import_path = require("path");
(0, import_dotenv.config)({ path: (0, import_path.resolve)(process.cwd(), "../../.env") });
console.log("DATABASE_URL is:", process.env.DATABASE_URL);
async function run() {
  const { main: main2 } = await Promise.resolve().then(() => (init_seed(), seed_exports));
  const { default: prisma2 } = await Promise.resolve().then(() => (init_client(), client_exports));
  try {
    await main2();
  } catch (e) {
    console.error("\u274C Seed failed:", e);
    process.exit(1);
  } finally {
    await prisma2.$disconnect();
    process.exit(0);
  }
}
run();
