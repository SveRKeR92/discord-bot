const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');

/**
 * Deletes all messages in the current channel between two message IDs (inclusive).
 * Behavior:
 *  - Requires the user to have ManageMessages permission and the bot to have ManageMessages.
 *  - Takes two message IDs: startId and endId. Order doesn't matter; the command will determine which is earlier.
 *  - Fetches messages around the later ID and collects backward until the earlier ID is reached.
 *  - Deletes messages in batches. Messages older than 14 days cannot be bulk deleted and will be deleted one-by-one.
 */

module.exports = {
    data: new SlashCommandBuilder()
        .setName('purge-range')
        .setDescription('Delete all messages between two message IDs (inclusive) in this channel')
        .addStringOption(option => option.setName('start').setDescription('First message ID').setRequired(true))
        .addStringOption(option => option.setName('end').setDescription('Second message ID').setRequired(true)),

    async execute(interaction) {
        // permission checks
        const memberPerm = interaction.member.permissions;
        const botMember = await interaction.guild.members.fetchMe();
        const botPerm = botMember.permissions;

        if (!memberPerm.has(PermissionsBitField.Flags.ManageMessages)) {
            return interaction.reply({ content: 'You need the Manage Messages permission to use this command.', ephemeral: true });
        }
        if (!botPerm.has(PermissionsBitField.Flags.ManageMessages)) {
            return interaction.reply({ content: 'I need the Manage Messages permission to delete messages here.', ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });

        const startId = interaction.options.getString('start');
        const endId = interaction.options.getString('end');

        if (!/^[0-9]{17,20}$/.test(startId) || !/^[0-9]{17,20}$/.test(endId)) {
            return interaction.editReply({ content: 'One or both of the provided IDs do not look like valid message IDs.' });
        }

        // determine older and newer by message creation timestamp
        const channel = interaction.channel;

        let msgA, msgB;
        try {
            msgA = await channel.messages.fetch(startId);
            msgB = await channel.messages.fetch(endId);
        } catch (err) {
            return interaction.editReply({ content: 'Failed to fetch one or both messages. Ensure the IDs are from this channel and I can see them.' });
        }

        // older = earlier createdAt
        let older = msgA.createdTimestamp <= msgB.createdTimestamp ? msgA : msgB;
        let newer = msgA === older ? msgB : msgA;

        // collect messages from newer going backwards until including older
        const collected = new Map();
        let lastId = newer.id;
        let done = false;

        // include the newer message first
        collected.set(newer.id, newer);

        while (!done) {
            // fetch up to 100 messages before lastId (excluding lastId)
            const fetched = await channel.messages.fetch({ before: lastId, limit: 100 });
            if (fetched.size === 0) break;

            for (const [id, message] of fetched) {
                collected.set(id, message);
                if (id === older.id) {
                    done = true;
                    break;
                }
            }

            // prepare for next loop: set lastId to the oldest fetched message id
            lastId = [...fetched.keys()].pop();
            if (!lastId) break;
            // safety: if we already reached >5000 messages, stop to avoid rate issues
            if (collected.size > 5000) break;
        }

        // If older wasn't found (maybe it's older than history limit), try to include it if it was the earlier fetched message
        if (!collected.has(older.id)) {
            // It's possible the older message is older than the fetched range (more than ~1000 messages away).
            // We can still attempt individual fetch; try to fetch older explicitly and insert if possible.
            try {
                const explicit = await channel.messages.fetch(older.id);
                collected.set(explicit.id, explicit);
            } catch (e) {
                return interaction.editReply({ content: 'Could not reach the start message while scanning the channel. The range may be too large.' });
            }
        }

        // Filter collected messages to only those between older and newer timestamps (inclusive)
        const messagesToDelete = Array.from(collected.values()).filter(m => m.createdTimestamp >= older.createdTimestamp && m.createdTimestamp <= newer.createdTimestamp);

        if (messagesToDelete.length === 0) {
            return interaction.editReply({ content: 'No messages found in that range.' });
        }

        // Sort by createdTimestamp ascending (older -> newer) for consistent deletion
        messagesToDelete.sort((a, b) => a.createdTimestamp - b.createdTimestamp);

        // Partition into those <14 days old (can use bulkDelete) and older ones
        const now = Date.now();
        const bulkable = [];
        const nonBulk = [];

        for (const m of messagesToDelete) {
            if (now - m.createdTimestamp <= 14 * 24 * 60 * 60 * 1000) bulkable.push(m);
            else nonBulk.push(m);
        }

        let deletedCount = 0;

        // Bulk delete in batches of 100
        while (bulkable.length > 0) {
            const batch = bulkable.splice(-100); // take up to 100 from the end
            try {
                const ids = batch.map(m => m.id);
                const res = await channel.bulkDelete(ids, true);
                deletedCount += res.size;
                // If some messages couldn't be bulk deleted (e.g., due to age), they won't be in res, handle by moving to nonBulk
                const resIds = new Set(res.map(m => m.id));
                for (const b of batch) {
                    if (!resIds.has(b.id)) nonBulk.push(b);
                }
            } catch (err) {
                // If bulkDelete fails, fallback to individual deletion for this batch
                for (const b of batch) {
                    try {
                        await b.delete();
                        deletedCount++;
                    } catch (e) {
                        // ignore individual failures
                    }
                }
            }
        }

        // Delete older messages individually (rate-limited)
        for (const m of nonBulk) {
            try {
                await m.delete();
                deletedCount++;
            } catch (e) {
                // ignore
            }
            // small delay to avoid hitting strict rate limits
            await new Promise(r => setTimeout(r, 250));
        }

        return interaction.editReply({ content: `Deleted approximately ${deletedCount} messages between the given IDs.` });
    },
};
