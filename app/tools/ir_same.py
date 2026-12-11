#!/usr/bin/env python3
"""fm1.toml's ir_pass: the IR unchanged. It is here only so the build goes through LLVM IR, which the build's
stack check (stack_check = true) needs: `ir_same.py IN.ll OUT.ll [UNIT]`."""
import shutil, sys
shutil.copyfile(sys.argv[1], sys.argv[2])
