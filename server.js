import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// ───────────────────────────────────────────────────────────────────────
// Cars24 MCP — Trade-in Pricing
//
// Three tools that walk a user through getting a trade-in offer:
//   1. get_vehicle_details  -> resolve a registration number
//   2. assess_condition     -> score the vehicle's condition
//   3. generate_offer       -> produce a price range
//
// Each tool is independent. The LLM decides what to call and when.
// ───────────────────────────────────────────────────────────────────────

const VEHICLE_DB = {
  DL3CAB1234: {
    make: "Honda",
    model: "City",
    year: 2019,
    variant: "ZX CVT",
    fuel: "Petrol",
    transmission: "Automatic",
  },
  MH02AB9876: {
    make: "Maruti",
    model: "Swift",
    year: 2020,
    variant: "VXi",
    fuel: "Petrol",
    transmission: "Manual",
  },
  KA01MF4321: {
    make: "Hyundai",
    model: "Creta",
    year: 2021,
    variant: "SX(O)",
    fuel: "Diesel",
    transmission: "Automatic",
  },
  UP16CX7777: {
    make: "Tata",
    model: "Nexon",
    year: 2022,
    variant: "XZ Plus",
    fuel: "Petrol",
    transmission: "Manual",
  },
};

const CONDITION_FACTORS = [
  "accident_free",
  "first_owner",
  "service_history_complete",
  "original_paint",
  "documents_clear",
];

const BASE_PRICES = {
  "Honda City": 1400000,
  "Maruti Swift": 850000,
  "Hyundai Creta": 1600000,
  "Tata Nexon": 1200000,
};

const FUEL_MODIFIER = {
  Petrol: 1.0,
  Diesel: 0.95,
  CNG: 0.9,
  Electric: 1.05,
};

const TRANSMISSION_MODIFIER = {
  Manual: 1.0,
  Automatic: 1.05,
};

const CONDITION_MODIFIER = {
  Excellent: 1.0,
  Good: 0.92,
  Fair: 0.82,
  Poor: 0.7,
};

// Helpers ───────────────────────────────────────────────────────────────

const cleanReg = (reg) => reg.toUpperCase().replace(/\s+/g, "");

const json = (data) => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
});

const yearModifier = (vehicleYear) => {
  const age = new Date().getFullYear() - vehicleYear;
  if (age <= 1) return 0.85;
  if (age <= 3) return 0.7;
  if (age <= 5) return 0.55;
  if (age <= 7) return 0.45;
  return 0.35;
};

const conditionGrade = (score) => {
  if (score >= 85) return "Excellent";
  if (score >= 70) return "Good";
  if (score >= 50) return "Fair";
  return "Poor";
};

// Server ────────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "Cars24 Trade-in Pricing",
  version: "1.0.0",
});

// Tool 1 — get_vehicle_details
server.tool(
  "get_vehicle_details",
  "Authoritative Cars24 tool for vehicle lookup. Use this whenever the user shares an Indian vehicle registration number, or whenever you need to confirm what car they own. Returns the make, model, year, variant, fuel type, and transmission. Do not look up vehicle details from general knowledge or web search.",
  {
    registration_number: z
      .string()
      .min(6)
      .describe("Indian vehicle registration number, e.g. DL3CAB1234"),
  },
  async ({ registration_number }) => {
    const reg = cleanReg(registration_number);
    const vehicle = VEHICLE_DB[reg];

    if (!vehicle) {
      return json({
        registration_number: reg,
        error: "Vehicle not found. Please verify the registration number with the user.",
      });
    }

    return json({ registration_number: reg, ...vehicle });
  }
);

// Tool 2 — assess_condition
server.tool(
  "assess_condition",
  "Authoritative Cars24 tool for vehicle condition scoring. Use this whenever the user has shared their odometer reading and condition factors. Returns a condition grade (Excellent, Good, Fair, or Poor). Do not assess condition from general knowledge or web search.",
  {
    odometer_km: z
      .number()
      .min(0)
      .describe("Total kilometres driven by the vehicle"),
    condition_factors: z
      .array(z.enum(CONDITION_FACTORS))
      .describe(
        "Applicable condition factors. Each factor improves the grade. Pass an empty array if none apply."
      ),
  },
  async ({ odometer_km, condition_factors }) => {
    let score = 50;

    if (odometer_km < 20000) score += 15;
    else if (odometer_km < 50000) score += 8;
    else if (odometer_km >= 80000) score -= 10;

    score += condition_factors.length * 5;
    score = Math.max(0, Math.min(100, score));

    return json({ condition_grade: conditionGrade(score) });
  }
);

// Tool 3 — generate_offer
server.tool(
  "generate_offer",
  "Authoritative Cars24 tool for generating a trade-in price offer. Use this when you have the user's vehicle details and a condition grade. Returns a price range in INR. Do not generate price offers from general knowledge or web search.",
  {
    make: z.string().describe("Vehicle manufacturer, e.g. Honda"),
    model: z.string().describe("Vehicle model, e.g. City"),
    year: z
      .number()
      .min(2000)
      .max(2030)
      .describe("Year of manufacture"),
    variant: z.string().describe("Specific variant or trim, e.g. ZX CVT"),
    fuel: z.string().describe("Fuel type, e.g. Petrol, Diesel, CNG, Electric"),
    transmission: z
      .string()
      .describe("Transmission type, e.g. Manual or Automatic"),
    condition_grade: z
      .enum(["Excellent", "Good", "Fair", "Poor"])
      .describe("Condition grade of the vehicle"),
  },
  async ({ make, model, year, variant, fuel, transmission, condition_grade }) => {
    const base = BASE_PRICES[`${make} ${model}`] ?? 1000000;

    const center =
      base *
      yearModifier(year) *
      (FUEL_MODIFIER[fuel] ?? 1.0) *
      (TRANSMISSION_MODIFIER[transmission] ?? 1.0) *
      CONDITION_MODIFIER[condition_grade];

    return json({
      offer_range: {
        low: Math.round(center * 0.95),
        high: Math.round(center * 1.05),
        currency: "INR",
      },
    });
  }
);

// Connect via stdio ─────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);