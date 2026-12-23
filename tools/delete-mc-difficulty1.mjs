#!/usr/bin/env node
// One-off cleanup: delete exactly MC problems with difficulty 1.00, their vectors, and all submissions of WYK23F30.
import fs from 'node:fs'; import path from 'node:path'; import dotenv from 'dotenv'; import { MongoClient } from 'mongodb';
dotenv.config({ path: ['.env.local', '.env'], override: false });
const APPLY = process.argv.includes('--apply'); const USERNAME='WYK23F30';
const client=new MongoClient(process.env.MONGODB_URI); await client.connect(); const db=client.db(process.env.MONGODB_DB||'wyk_math');
const problems=await db.collection('problems').find({id:/^MC/,difficulty:1}).toArray();
if(problems.length!==215) throw new Error('Safety check failed: expected 215 MC difficulty=1 problems, got '+problems.length);
const ids=problems.map(p=>p.id); if(ids.some(id=>!String(id).startsWith('MC'))) throw new Error('Non-MC id in target set');
const vectors=await db.collection('problem_vectors').find({problemId:{$in:ids}}).toArray();
const submissions=await db.collection('submissions').find({username:USERNAME}).toArray();
const statsBefore=await db.collection('userstats').findOne({username:USERNAME});
const summary={at:new Date().toISOString(),problems:problems.length,vectors:vectors.length,submissions:submissions.length,username:USERNAME,problemIds:ids,submissionIds:submissions.map(s=>s._id)};
console.log(JSON.stringify({problems:problems.length,vectors:vectors.length,submissions:submissions.length,username:USERNAME,otherUsersSubmissionsToDeleted:submissions.filter(s=>ids.includes(s.problemId)).length,statsBeforeStates:Object.keys(statsBefore?.states||{}).length},null,1));
if(!APPLY){console.log('dry-run only');await client.close();process.exit(0)}
const bdir=path.join('data/mathconceptition/backups'); const stamp=new Date().toISOString().replace(/[:.]/g,'-'); const dir=path.join(bdir,stamp+'-delete-mc-lv1'); fs.mkdirSync(dir,{recursive:true});
fs.writeFileSync(path.join(dir,'problems.json'),JSON.stringify(problems,null,1)); fs.writeFileSync(path.join(dir,'problem_vectors.json'),JSON.stringify(vectors,null,1)); fs.writeFileSync(path.join(dir,'submissions-WYK23F30.json'),JSON.stringify(submissions,null,1)); fs.writeFileSync(path.join(dir,'userstats-WYK23F30.json'),JSON.stringify(statsBefore,null,1)); fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({...summary,dir},null,1));
const sr=await db.collection('submissions').deleteMany({username:USERNAME,_id:{$in:submissions.map(s=>s._id)}}); if(sr.deletedCount!==submissions.length) throw new Error('submission delete count mismatch '+sr.deletedCount+'/'+submissions.length);
const vr=await db.collection('problem_vectors').deleteMany({problemId:{$in:ids}}); const pr=await db.collection('problems').deleteMany({id:{$in:ids},difficulty:1,$or:[{id:/^MC/}]}); if(pr.deletedCount!==215) throw new Error('problem delete count mismatch '+pr.deletedCount);
await db.collection('metadata').updateOne({_key:'problemsVersion'},{$set:{version:Date.now(),updatedAt:new Date(),reason:'delete-mc-difficulty1'}},{upsert:true});
const out={backup:dir,deletedProblems:pr.deletedCount,deletedVectors:vr.deletedCount,deletedSubmissions:sr.deletedCount}; console.log(JSON.stringify(out,null,1)); fs.writeFileSync(path.join(dir,'deletion-result.json'),JSON.stringify(out,null,1)); await client.close();
