import {
  type ProfileInput,
  profileInputSchema,
  telegramChatInputSchema,
} from "@et/contracts"
import { queryOptions } from "@tanstack/react-query"
import { api, json } from "@/lib/api"

export type { ProfileInput }

export type CandidateProfile = {
  id: string
  organizationId: string
  name: string
  email: string
  phone: string | null
  location: string
  headline: string
  summary: string
  skills: string[]
  links: Record<string, string>
  experience: Array<{
    company: string
    title: string
    start: string
    end: string
    bullets: string[]
  }>
  education: Array<{ degree: string; school: string; year: string }>
  preferences: {
    titles: string[]
    seniority: string
    locations: string[]
    remoteOk: boolean
    minMatchScore: number
    excludeKeywords: string[]
    avoidKeywords: string[]
  }
  sources: {
    channels: string[]
    messagesPerChannel: number
    linkedIn: { keywords: string; location: string }
  }
  createdAt: string
  updatedAt: string
}

type ProfileResponse = { profile: CandidateProfile | null }

export async function getProfile(): Promise<CandidateProfile | null> {
  return (await api<ProfileResponse>("/api/v1/profile")).profile
}

export async function saveProfile(
  input: ProfileInput
): Promise<CandidateProfile | null> {
  const response = await api<ProfileResponse>(
    "/api/v1/profile",
    json("PUT", profileInputSchema.parse(input))
  )
  return response.profile
}

export const profileQueryOptions = queryOptions({
  queryKey: ["profile"] as const,
  queryFn: getProfile,
})

export type ReminderStatus = {
  enabled: boolean
  days: number
  checkMinutes: number
  upcoming: Array<{
    id: string
    title: string | null
    company: string | null
    url: string | null
    deadlineAt: string
    daysLeft: number
    reminded: boolean
  }>
}

export async function getReminderStatus(): Promise<ReminderStatus> {
  return await api<ReminderStatus>("/api/v1/reminders")
}

export async function sendTestReminder(): Promise<{ sent: boolean }> {
  return await api<{ sent: boolean }>("/api/v1/reminders/test", {
    method: "POST",
  })
}

export async function sendRemindersNow(): Promise<{ sent: number }> {
  return await api<{ sent: number }>("/api/v1/reminders/send", {
    method: "POST",
  })
}

export const remindersQueryOptions = queryOptions({
  queryKey: ["reminders"] as const,
  queryFn: getReminderStatus,
})

export type TelegramChat = { chatId: string }

export async function getTelegramChat(): Promise<TelegramChat> {
  return await api<TelegramChat>("/api/v1/profile/telegram")
}

export async function saveTelegramChat(chatId: string): Promise<TelegramChat> {
  return await api<TelegramChat>(
    "/api/v1/profile/telegram",
    json("PUT", telegramChatInputSchema.parse({ chatId }))
  )
}

export const telegramChatQueryOptions = queryOptions({
  queryKey: ["profile", "telegram"] as const,
  queryFn: getTelegramChat,
})
