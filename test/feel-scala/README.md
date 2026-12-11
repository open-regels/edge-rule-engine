# feel-scala's own tests

Operaton 2.1.5 evaluates FEEL with [feel-scala](https://github.com/camunda/feel-scala) 1.21.1. Its
test suite pins down far more of FEEL than our recorded fixtures can, so it is ported here and
run against this engine: `test/feel-scala.test.ts`.

`cases.json` holds every assertion of feel-scala's FEEL tests (`src/test/scala/org/camunda/feel`,
the folders `impl/interpreter`, `impl/builtin` and `examples`, at tag
[`1.21.1`](https://github.com/camunda/feel-scala/tree/1.21.1)) that evaluates a literal expression,
or literal unary tests against a literal input, and expects a result, null, or a failure. Each
case keeps the file and line it comes from, and the name of its test.

The cases are derived from feel-scala, which is licensed under the Apache License 2.0: see
`LICENSE` and `NOTICE` in this folder. The derived files (`cases.json`) are distributed under the
same licence. Changed from the original: the assertions are taken out of their Scala tests, and
their values written as JSON.

## Porting again

```sh
git clone --depth 1 --branch 1.21.1 https://github.com/camunda/feel-scala /tmp/feel-scala
node scripts/port-feel-scala-tests.mjs /tmp/feel-scala
```

The script lists what it leaves out, by reason: about 150 assertions, mostly an expression built
by string interpolation, functions or a context set up in Scala, or a value of a Java type FEEL
has no literal for. Tests that ScalaTest ignores are left out too.

## How a case is checked

An expression is evaluated with `parseExpression`, unary tests with `parseUnaryTests`. The
expected value is compared as Scala compares it: numbers by value, contexts by their entries. A
case feel-scala's tests run through `FeelEngine` (`evaluateExpression`, `evaluateUnaryTests`)
compares the result as Java receives it, so a time there has lost its zone; a case they run
through the interpreter (`eval`) compares the FEEL value itself.

A case this engine answers differently on purpose goes in `known-differences.ts`, with its
reason. There are none: all of the cases give feel-scala's answer.
