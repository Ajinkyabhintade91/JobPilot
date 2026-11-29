import { useState } from 'react'
import { Alert, Button, Card, Center, PasswordInput, Stack, Text, TextInput } from '@mantine/core'
import { supabase } from '../lib/supabase'
import { BrandMark } from '../shell/AppHeader'

export function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setError(error.message)
    setLoading(false)
  }

  return (
    <Center h="100vh" p="md">
      <Card withBorder w={380} p="lg">
        <form onSubmit={signIn}>
          <Stack>
            <div>
              <BrandMark />
              <Text size="sm" c="dimmed" mt={4}>
                Your overnight job pipeline.
              </Text>
            </div>
            <TextInput
              label="Email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
              required
            />
            <PasswordInput
              label="Password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              required
            />
            {error && <Alert color="red">{error}</Alert>}
            <Button type="submit" loading={loading}>
              Sign in
            </Button>
          </Stack>
        </form>
      </Card>
    </Center>
  )
}
