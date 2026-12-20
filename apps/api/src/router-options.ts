// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// How the API's router reads path parameters. Registered SIT case keys are built from the test's full name and run well
// past the router's default of 100 characters, which answered 414 to every get, suspend, archive or restore by key.

export const ROUTER_OPTIONS = { maxParamLength: 300 };
