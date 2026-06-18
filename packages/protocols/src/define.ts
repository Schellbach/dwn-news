import type { SchemaMap, TypedProtocol } from '@enbox/api';
import type { ProtocolDefinition } from '@enbox/dwn-sdk-js';

/**
 * Local mirror of `@enbox/api`'s `defineProtocol` (verified upstream to be a
 * pure identity wrapper: `return { definition }`). Inlined so this package
 * has ZERO runtime dependencies — the schema map is a phantom type — which
 * keeps native Node modules out of browser/SSR bundles that only need the
 * protocol definitions.
 */
export function defineProtocol<D extends ProtocolDefinition, M extends SchemaMap>(
  definition: D,
  _schemaMap: M,
): TypedProtocol<D, M> {
  return { definition } as TypedProtocol<D, M>;
}
