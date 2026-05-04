# Cars24 Trade-in MCP Server

A small MCP server that exposes the Cars24 trade-in pricing flow as three tools. You run the server, connect it to Claude (Claude Desktop or claude.ai), and Claude orchestrates the flow: it asks the user for what's needed, calls the tools in the right order, and returns a price range.

## What it does

Selling a used car on Cars24 today means filling a form, waiting, and getting a price after a branch visit. The goal here was to see what happens when an LLM drives that journey instead. The user types one line ("I want to sell my Honda City, registration DL3CAB1234"), Claude figures out what to ask, what to call, and in what order. No hardcoded flow.

## The 3 tools

| Tool | Input | Output |
|------|-------|--------|
| `get_vehicle_details` | `registration_number` | `make`, `model`, `year`, `variant`, `fuel`, `transmission` |
| `assess_condition` | `odometer_km`, `condition_factors[]` | `condition_grade` (Excellent / Good / Fair / Poor) |
| `generate_offer` | `make`, `model`, `year`, `variant`, `fuel`, `transmission`, `condition_grade` | `offer_range` (low, high, INR) |

A few notes on the shapes:

`assess_condition` does not take the registration. It only needs the odometer and the condition factors. Keeping it stateless meant the grading logic stays pure and easy to test without faking a vehicle lookup.

`generate_offer` takes the full vehicle spec, not the registration. Claude passes the vehicle details forward from the first call. This means `generate_offer` does not need to re-resolve the registration, and the pricing service can be hit directly without a DB lookup.

## The schema decision worth calling out

`condition_factors` in `assess_condition` is a typed enum array, not free text.

```json
"condition_factors": ["accident_free", "first_owner", "service_history_complete", "original_paint", "documents_clear"]
```

The five allowed values are:
- `accident_free`
- `first_owner`
- `service_history_complete`
- `original_paint`
- `documents_clear`

The alternative was free text, like `"minor scratches, AC weak, one owner"`. More natural for the user to say, but the LLM ends up wording the same condition differently every run, and the server cannot grade it consistently. With the enum, the LLM maps the user's natural language to the allow-list, and the server gets the same input shape every time. Same factors in, same grade out.

The cost is expressiveness. If a condition does not map to one of the five factors, it gets dropped from the score. For a pricing flow, that tradeoff is worth it. Predictable beats creative.

## How orchestration works

The server exposes three tools. Claude (running in Claude Desktop or claude.ai with the connector enabled) reads the tool schemas and figures out the flow itself. The user sends something like:

> "I want to sell my Honda City, registration DL3CAB1234"

Claude then decides:
1. Call `get_vehicle_details` to confirm the vehicle.
2. Ask the user for the odometer reading and condition.
3. Call `assess_condition` with the odometer and the mapped enum values.
4. Call `generate_offer` with the vehicle spec and the grade from step 3.
5. Reply with the price range and a short summary.

None of this sequence is hardcoded in the server. Claude picks it up from the tool descriptions and the conversation.

## Running locally

```bash
npm install
node server.js
```

The server starts on `localhost:3000` (or whatever port `server.js` is configured for).

To use it with Claude, add it as an MCP server in Claude Desktop's config, or connect it as a custom connector in claude.ai. Once connected, the three tools show up in Claude's tool list and you can start a conversation like the one above.

## Test vehicles (mock data)

| Registration | Vehicle |
|-------------|---------|
| DL3CAB1234 | 2019 Honda City ZX CVT |
| MH02AB9876 | 2020 Maruti Swift VXi |
| KA01MF4321 | 2021 Hyundai Creta SX(O) |
| UP16CX7777 | 2022 Tata Nexon XZ+ Dark |

## Stack

Node.js with Express. All vehicle and pricing data is mocked. In a real build, `get_vehicle_details` would call the Vahan API, and `generate_offer` would hit the Cars24 pricing engine.