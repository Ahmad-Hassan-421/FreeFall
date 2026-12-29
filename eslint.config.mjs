import eslint from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['out/**', 'dist/**', 'runtime/**', 'test-results/**'] },
  { files: ['**/*.ts', '**/*.tsx'], extends: [eslint.configs.recommended, ...tseslint.configs.recommended] }
)
