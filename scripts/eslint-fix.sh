#!/bin/bash
# Wrapper to run eslint --fix without failing on pre-existing errors.
# TODO: Once the codebase is clean, remove this wrapper and use 'eslint --fix --max-warnings=0' directly.
eslint --fix "$@" || true
