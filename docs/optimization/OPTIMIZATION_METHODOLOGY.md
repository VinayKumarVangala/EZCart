# Optimisation methodology

1. State the problem and measure it. No baseline, no optimisation.
2. Compare at least one alternative on the same machine, data and run.
3. Check correctness inside the benchmark. A wrong result aborts it.
4. Keep the simpler option unless the gain matters to a real workload.
5. Record the result, including results that argue against the change, in the component README and in the [register](OPTIMIZATION_REGISTER.md).

Mark an entry "measured" only with a reproducible command and a stored result. Complexity claims are labelled as theory.
