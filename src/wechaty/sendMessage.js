import dotenv from 'dotenv'
dotenv.config()
const env = dotenv.config().parsed

const botName = env.BOT_NAME
const autoReplyPrefix = env.AUTO_REPLY_PREFIX ? env.AUTO_REPLY_PREFIX : ''
const aliasWhiteList = env.ALIAS_WHITELIST ? env.ALIAS_WHITELIST.split(',') : []
const roomWhiteList = env.ROOM_WHITELIST ? env.ROOM_WHITELIST.split(',') : []

import { getServe } from './serve.js'
import { textToSpeech, saveAudio } from '../speech/index.js'
import { FileBox } from 'wechaty'

async function sendWithVoice(target, text, mentionContact = null) {
  try {
    if (mentionContact) {
      await target.say(text, mentionContact)
    } else {
      await target.say(text)
    }

    const audioPath = await textToSpeech(text)
    if (audioPath) {
      const audioFile = FileBox.fromFile(audioPath)
      if (mentionContact) {
        await target.say(audioFile, mentionContact)
      } else {
        await target.say(audioFile)
      }
    }
  } catch (e) {
    console.error('发送失败:', e)
  }
}

export async function defaultMessage(msg, bot, ServiceType = 'GPT') {
  const getReply = getServe(ServiceType)
  const contact = msg.talker()
  const content = msg.text()
  const room = msg.room()
  const roomName = (await room?.topic()) || null
  const remarkName = await contact.alias()
  const name = await contact.name()
  const isText = msg.type() === bot.Message.Type.Text
  const isAudio = msg.type() === bot.Message.Type.Audio
  const isRoom = roomWhiteList.includes(roomName) && (content.includes(`${botName}`) || isAudio)
  const isAlias = aliasWhiteList.includes(remarkName) || aliasWhiteList.includes(name)
  const isBotSelf = botName === `@${remarkName}` || botName === `@${name}`
  const isBotSelfDebug = content.trimStart().startsWith('你是谁')

  if (isBotSelf && !isBotSelfDebug) return

  let question = ''

  if (isAudio) {
    await saveAudio(msg)
    console.log('收到语音消息，已保存')
    return
  }

  if (!isText) return

  question = content

  try {
    if (isRoom && room) {
      let processedQuestion = question.replace(`${botName}`, '').trim()
      if (processedQuestion.startsWith(`${autoReplyPrefix}`)) {
        processedQuestion = processedQuestion.replace(`${autoReplyPrefix}`, '').trim()
        const mentionText = await msg.mentionText()
        const finalQuestion = mentionText || processedQuestion
        console.log('🌸 question:', finalQuestion)
        const response = await getReply(finalQuestion)
        await sendWithVoice(room, response, contact)
      }
    }

    if (isAlias && !room) {
      let processedQuestion = question.trim()
      if (processedQuestion.startsWith(`${autoReplyPrefix}`)) {
        processedQuestion = processedQuestion.replace(`${autoReplyPrefix}`, '').trim()
        console.log('🌸 content:', processedQuestion)
        const response = await getReply(processedQuestion)
        await sendWithVoice(contact, response)
      }
    }
  } catch (e) {
    console.error(e)
  }
}

export async function shardingMessage(message, bot) {
  const talker = message.talker()
  const isText = message.type() === bot.Message.Type.Text
  if (talker.self() || message.type() > 10 || (talker.name() === '微信团队' && isText)) {
    return
  }
  const text = message.text()
  const room = message.room()
  if (!room) {
    console.log(`Chat GPT Enabled User: ${talker.name()}`)
    const response = await getChatGPTReply(text)
    await trySay(talker, response)
    return
  }
  let realText = splitMessage(text)
  if (text.indexOf(`${botName}`) === -1) {
    return
  }
  realText = text.replace(`${botName}`, '')
  const topic = await room.topic()
  const response = await getChatGPTReply(realText)
  const result = `${realText}\n ---------------- \n ${response}`
  await trySay(room, result)
}

const SINGLE_MESSAGE_MAX_SIZE = 500

async function trySay(talker, msg) {
  const messages = []
  let message = msg
  while (message.length > SINGLE_MESSAGE_MAX_SIZE) {
    messages.push(message.slice(0, SINGLE_MESSAGE_MAX_SIZE))
    message = message.slice(SINGLE_MESSAGE_MAX_SIZE)
  }
  messages.push(message)
  for (const m of messages) {
    await talker.say(m)
  }
}

async function splitMessage(text) {
  let realText = text
  const item = text.split('- - - - - - - - - - - - - - -')
  if (item.length > 1) {
    realText = item[item.length - 1]
  }
  return realText
}
