// Creates the bucket that the browser tests upload to, once storage is up.
const { createRequire } = require('node:module')
const path = require('node:path')
const { S3Client, CreateBucketCommand } = createRequire(path.join(__dirname, '../backend/package.json'))('@aws-sdk/client-s3')

const client = new S3Client({
  region: 'us-east-1',
  endpoint: process.env.S3_ENDPOINT,
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY, secretAccessKey: process.env.S3_SECRET_KEY },
})

async function main() {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await client.send(new CreateBucketCommand({ Bucket: process.env.S3_BUCKET }))
      return
    } catch (error) {
      if (error.name === 'BucketAlreadyOwnedByYou') return
      if (attempt === 30) throw error
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
