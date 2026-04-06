import dotenv from 'dotenv'
// 加载环境变量
dotenv.config()
const env = dotenv.config().parsed // 环境参数

// 从环境变量中导入机器人的名称
const botName = env.BOT_NAME

// 从环境变量中导入需要自动回复的消息前缀，默认配空串或不配置则等于无前缀
const autoReplyPrefix = env.AUTO_REPLY_PREFIX ? env.AUTO_REPLY_PREFIX : ''

// 从环境变量中导入联系人白名单
const aliasWhiteList = env.ALIAS_WHITELIST ? env.ALIAS_WHITELIST.split(',') : []

// 从环境变量中导入群聊白名单
const roomWhiteList = env.ROOM_WHITELIST ? env.ROOM_WHITELIST.split(',') : []

// 语音功能配置
const enableVoiceReply = env.ENABLE_VOICE_REPLY === 'true'
const enableVoiceInput = env.ENABLE_VOICE_INPUT === 'true'

import { getServe } from './serve.js'
import { textToSpeech, speechToText } from '../speech/index.js'
import { FileBox } from 'wechaty'

/**
 * 默认消息发送
 * @param msg
 * @param bot
 * @param ServiceType 服务类型 'GPT' | 'Kimi'
 * @returns {Promise<void>}
 */
export async function defaultMessage(msg, bot, ServiceType = 'GPT') {
  const getReply = getServe(ServiceType)
  const contact = msg.talker() // 发消息人
  const receiver = msg.to() // 消息接收人
  const content = msg.text() // 消息内容
  const room = msg.room() // 是否是群消息
  const roomName = (await room?.topic()) || null // 群名称
  const alias = (await contact.alias()) || (await contact.name()) // 发消息人昵称
  const remarkName = await contact.alias() // 备注名称
  const name = await contact.name() // 微信名称
  const isText = msg.type() === bot.Message.Type.Text // 消息类型是否为文本
  const isAudio = msg.type() === bot.Message.Type.Audio // 消息类型是否为语音
  const isRoom = roomWhiteList.includes(roomName) && (content.includes(`${botName}`) || isAudio) // 是否在群聊白名单内并且艾特了机器人或发了语音
  const isAlias = aliasWhiteList.includes(remarkName) || aliasWhiteList.includes(name) // 发消息的人是否在联系人白名单内
  const isBotSelf = botName === `@${remarkName}` || botName === `@${name}` // 是否是机器人自己
  const isBotSelfDebug = content.trimStart().startsWith('你是谁') // 是否是机器人自己的调试消息
  
  if (isBotSelf && !isBotSelfDebug) return // 如果是机器人自己发送的消息则不处理

  let question = ''

  try {
    // 处理语音输入
    if (isAudio && enableVoiceInput) {
      console.log('🎤 收到语音消息，正在处理...')
      const audioText = await speechToText(msg)
      if (audioText) {
        question = audioText
        console.log('🎤 语音转文字结果:', question)
      } else {
        console.log('⚠️ 语音识别未配置，跳过语音消息')
        return
      }
    } else if (isText) {
      // 处理文本输入
      question = content
    } else {
      return
    }

    let response = ''

    // 区分群聊和私聊
    // 群聊消息
    if (isRoom && room) {
      let processedQuestion = question
      if (isText) {
        processedQuestion = question.replace(`${botName}`, '').trim()
      }
      
      if (processedQuestion.startsWith(`${autoReplyPrefix}`) || isAudio) {
        if (isText) {
          processedQuestion = processedQuestion.replace(`${autoReplyPrefix}`, '').trim()
        }
        const mentionText = isText ? (await msg.mentionText()) : ''
        const finalQuestion = mentionText || processedQuestion
        console.log('🌸🌸🌸 / question: ', finalQuestion)
        response = await getReply(finalQuestion)
        
        await sendReply(room, response, contact)
      }
    }
    
    // 私人聊天
    if (isAlias && !room) {
      let processedQuestion = question
      if (isText) {
        processedQuestion = question.trim()
      }
      
      if (processedQuestion.startsWith(`${autoReplyPrefix}`) || isAudio) {
        if (isText) {
          processedQuestion = processedQuestion.replace(`${autoReplyPrefix}`, '').trim()
        }
        console.log('🌸🌸🌸 / content: ', processedQuestion)
        response = await getReply(processedQuestion)
        
        await sendReply(contact, response)
      }
    }
  } catch (e) {
    console.error(e)
  }
}

/**
 * 发送回复（支持文字和语音）
 * @param target 发送目标（room 或 contact）
 * @param text 回复内容
 * @param mentionContact 需要@的联系人（群聊时使用）
 */
async function sendReply(target, text, mentionContact = null) {
  try {
    // 先发送文字回复
    if (mentionContact) {
      await target.say(text, mentionContact)
    } else {
      await target.say(text)
    }

    // 如果启用了语音回复，则发送语音
    if (enableVoiceReply) {
      console.log('🎙️ 正在生成语音回复...')
      const audioPath = await textToSpeech(text)
      if (audioPath) {
        const audioFileBox = FileBox.fromFile(audioPath)
        if (mentionContact) {
          await target.say(audioFileBox, mentionContact)
        } else {
          await target.say(audioFileBox)
        }
        console.log('✅ 语音回复已发送')
      }
    }
  } catch (error) {
    console.error('❌ 发送回复失败:', error)
  }
}

/**
 * 分片消息发送
 * @param message
 * @param bot
 * @returns {Promise<void>}
 */
export async function shardingMessage(message, bot) {
  const talker = message.talker()
  const isText = message.type() === bot.Message.Type.Text // 消息类型是否为文本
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
  // 如果是群聊但不是指定艾特人那么就不进行发送消息
  if (text.indexOf(`${botName}`) === -1) {
    return
  }
  realText = text.replace(`${botName}`, '')
  const topic = await room.topic()
  const response = await getChatGPTReply(realText)
  const result = `${realText}\n ---------------- \n ${response}`
  await trySay(room, result)
}

// 分片长度
const SINGLE_MESSAGE_MAX_SIZE = 500

/**
 * 发送
 * @param talker 发送哪个  room为群聊类 text为单人
 * @param msg
 * @returns {Promise<void>}
 */
async function trySay(talker, msg) {
  const messages = []
  let message = msg
  while (message.length > SINGLE_MESSAGE_MAX_SIZE) {
    messages.push(message.slice(0, SINGLE_MESSAGE_MAX_SIZE))
    message = message.slice(SINGLE_MESSAGE_MAX_SIZE)
  }
  messages.push(message)
  for (const msg of messages) {
    await talker.say(msg)
  }
}

/**
 * 分组消息
 * @param text
 * @returns {Promise<*>}
 */
async function splitMessage(text) {
  let realText = text
  const item = text.split('- - - - - - - - - - - - - - -')
  if (item.length > 1) {
    realText = item[item.length - 1]
  }
  return realText
}
