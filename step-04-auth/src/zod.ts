// Start Zod before any other module loads.
//
// Better Auth loads a couple of its adapters with dynamic import(), so esbuild
// wraps Zod in lazy initializers in the Worker bundle. The MCP SDK builds its
// schemas at module load and would otherwise call Zod's lazy() helper before
// ZodLazy is initialized, which fails with "ZodLazy is not a constructor".
// Importing this tiny module first initializes Zod eagerly; keep it the first
// import in src/index.ts.
import { z } from "zod";
import * as z4 from "zod/v4";

// Calling lazy() here is the point: it fails loudly at this module if Zod is
// not initialized, before the MCP SDK gets a chance to use it.
void z;
void z4;
void z.lazy(() => z.string());

export {};
