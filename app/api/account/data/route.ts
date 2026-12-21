import { NextResponse } from 'next/server'
import { getUserId } from '@/lib/auth'
import {
  DELETE as deleteUserData,
  GET as exportUserData,
} from '@/app/api/team/users/[userId]/route'

export async function GET(request: Request) {
  const userId = await getUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  return exportUserData(request, { params: Promise.resolve({ userId }) })
}

export async function DELETE(request: Request) {
  const userId = await getUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  return deleteUserData(request, { params: Promise.resolve({ userId }) })
}
