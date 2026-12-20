
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "../public")));

const rooms = new Map();

const AUCTION_DURATION = 15;
const STARTING_BID = 100;
const MIN_INCREMENT = 50;
const FREEZE_DURATION = 5000;
const STEAL_AMOUNT = 100;
const TOTAL_ROUNDS = 5;

const ITEMS = [
    { name: "Golden Gaming Laptop", value: 500 },
    { name: "Diamond Headphones", value: 350 },
    { name: "Gaming Console", value: 450 },
    { name: "Smartphone Prototype", value: 400 },
    { name: "Rare Gaming Chair", value: 300 }
];

const MYSTERY_VALUES = [300, 450, 600, 750];

const MARKET_EVENTS = [
    {
        name: "BOOM",
        description: "Item values increased by 30%!",
        type: "boom"
    },
    {
        name: "CRASH",
        description: "Item values decreased by 30%!",
        type: "crash"
    },
    {
        name: "BONUS DROP",
        description: "Every player receives 100 bonus coins!",
        type: "bonus"
    },
    {
        name: "TAX EVENT",
        description: "Every player pays 50 coins in tax!",
        type: "tax"
    },
    {
        name: "MYSTERY AUCTION",
        description: "A mysterious treasure chest has appeared!",
        type: "mystery"
    }
];

// ==========================================
// HELPER FUNCTIONS
// ==========================================

function reply(callback, response) {
    if (typeof callback === "function") {
        callback(response);
    }
}

function randomItem(array) {
    return array[Math.floor(Math.random() * array.length)];
}

function generateRoomCode() {
    let code;

    do {
        code = Math.floor(100000 + Math.random() * 900000).toString();
    } while (rooms.has(code));

    return code;
}

function getRoomForPlayer(socketId) {
    for (const [code, room] of rooms) {
        const player = room.players.find(p => p.id === socketId);

        if (player) {
            return { code, room, player };
        }
    }

    return null;
}

function getPlayers(room) {
    return room.players.map(player => {
        const itemScore = player.items.reduce(
            (total, item) => total + item.score,
            0
        );

        return {
            id: player.id,
            name: player.name,
            coins: player.coins,
            score: itemScore,
            items: player.items.length
        };
    });
}

function updateLobby(code, room) {
    io.to(code).emit("lobbyUpdate", {
        roomCode: code,
        hostId: room.hostId,
        players: getPlayers(room)
    });
}

function emitPlayerCards(player) {
    io.to(player.id).emit("playerCards", {
        cards: { ...player.cards }
    });
}

function emitAllPlayerCards(room) {
    room.players.forEach(emitPlayerCards);
}

function emitItemEstimates(code, room, bluffOwner) {
    const auction = room.auction;

    room.players.forEach(player => {
        const isBluffOwner = player.id === bluffOwner.id;

        io.to(player.id).emit("itemEstimate", {
            value: isBluffOwner
                ? auction.itemValue
                : Math.max(50, Math.round(auction.itemValue * 0.4)),
            isBluff: !isBluffOwner
        });
    });
}

function createPlayer(id, name) {
    return {
        id,
        name,
        coins: 1000,
        cards: {
            bluff: true,
            freeze: true,
            steal: true,
            doubleDown: true
        },
        items: [],
        frozenUntil: 0
    };
}

// ==========================================
// FINAL LEADERBOARD
// ==========================================

function createLeaderboard(room) {
    return room.players
        .map(player => {
            const itemScore = player.items.reduce(
                (total, item) => total + item.score,
                0
            );

            return {
                id: player.id,
                name: player.name,
                coins: player.coins,
                itemScore,
                itemsWon: player.items.length,
                finalScore: player.coins + itemScore,
                items: player.items
            };
        })
        .sort((a, b) => b.finalScore - a.finalScore)
        .map((player, index) => ({
            ...player,
            rank: index + 1
        }));
}

// ==========================================
// FINISH AUCTION
// ==========================================

function finishAuction(code) {
    const room = rooms.get(code);

    if (!room || !room.auction || !room.auction.active) {
        return;
    }

    clearInterval(room.auction.timer);

    const auction = room.auction;
    auction.active = false;

    let result = {
        winner: null,
        winnerId: null,
        winningBid: 0,
        item: auction.item,
        round: room.round,
        totalRounds: TOTAL_ROUNDS
    };

    if (auction.highestBidderId) {
        const winner = room.players.find(
            player => player.id === auction.highestBidderId
        );

        if (winner && winner.coins >= auction.currentBid) {
            winner.coins -= auction.currentBid;

            const isDoubleDown =
                auction.doubleDownPlayerId === winner.id;

            const finalItemScore =
                auction.itemValue * (isDoubleDown ? 2 : 1);

            winner.items.push({
                name: auction.item,
                baseValue: auction.itemValue,
                multiplier: isDoubleDown ? 2 : 1,
                score: finalItemScore
            });

            result = {
                ...result,
                winner: winner.name,
                winnerId: winner.id,
                winningBid: auction.currentBid,
                remainingCoins: winner.coins,
                itemValue: auction.itemValue,
                itemScore: finalItemScore,
                doubleDown: isDoubleDown
            };
        }
    }

    const isLastRound = room.round >= TOTAL_ROUNDS;

    io.to(code).emit("auctionEnded", {
        ...result,
        hostId: room.hostId,
        nextRoundAvailable: !isLastRound
    });

    updateLobby(code, room);

    if (isLastRound) {
        room.gameFinished = true;

        const leaderboard = createLeaderboard(room);

        io.to(code).emit("gameFinished", {
            leaderboard,
            winner: leaderboard[0] || null,
            totalRounds: TOTAL_ROUNDS
        });

        console.log("Game completed:", code);
    } else {
        console.log(`Round ${room.round} finished:`, code);
    }
}

// ==========================================
// AUCTION TIMER
// ==========================================

function startTimer(code, room) {
    let remaining = AUCTION_DURATION;

    room.auction.timer = setInterval(() => {
        remaining--;

        io.to(code).emit("auctionTick", { remaining });

        if (remaining <= 0) {
            finishAuction(code);
        }
    }, 1000);
}

// ==========================================
// MARKET EVENT SYSTEM
// ==========================================

function applyMarketEvent(room, event) {
    let item;
    let itemValue;

    if (event.type === "mystery") {
        item = "Mystery Treasure Chest";
        itemValue = randomItem(MYSTERY_VALUES);
    } else {
        const selectedItem = room.itemPool[room.round - 1];

        item = selectedItem.name;
        itemValue = selectedItem.value;
    }

    if (event.type === "boom") {
        itemValue = Math.round(itemValue * 1.3);
    }

    if (event.type === "crash") {
        itemValue = Math.max(50, Math.round(itemValue * 0.7));
    }

    if (event.type === "bonus") {
        room.players.forEach(player => {
            player.coins += 100;
        });
    }

    if (event.type === "tax") {
        room.players.forEach(player => {
            player.coins = Math.max(0, player.coins - 50);
        });
    }

    return { item, itemValue };
}

// ==========================================
// HEALTH CHECK
// ==========================================

app.get("/health", (req, res) => {
    res.json({
        status: "success",
        message: "Chaos Auction server is running!"
    });
});

// ==========================================
// SOCKET CONNECTIONS
// ==========================================

io.on("connection", socket => {
    console.log("Player connected:", socket.id);

    // ======================================
    // CREATE ROOM
    // ======================================

    socket.on("createRoom", (data, callback) => {
        const name = String(data?.name || "").trim();

        if (!name || name.length > 15) {
            return reply(callback, {
                success: false,
                message: "Enter a valid player name."
            });
        }

        const code = generateRoomCode();

        const room = {
            hostId: socket.id,
            gameStarted: false,
            gameFinished: false,
            round: 0,
            itemPool: [...ITEMS].sort(() => Math.random() - 0.5),
            players: [createPlayer(socket.id, name)],
            auction: null
        };

        rooms.set(code, room);
        socket.join(code);

        reply(callback, {
            success: true,
            roomCode: code
        });

        updateLobby(code, room);
        emitAllPlayerCards(room);

        console.log("Room created:", code);
    });

    // ======================================
    // JOIN ROOM
    // ======================================

    socket.on("joinRoom", (data, callback) => {
        const name = String(data?.name || "").trim();
        const code = String(data?.code || "").trim();

        if (!name || name.length > 15) {
            return reply(callback, {
                success: false,
                message: "Enter a valid player name."
            });
        }

        const room = rooms.get(code);

        if (!room) {
            return reply(callback, {
                success: false,
                message: "Room not found!"
            });
        }

        if (room.gameStarted) {
            return reply(callback, {
                success: false,
                message: "This game has already started."
            });
        }

        if (room.players.length >= 8) {
            return reply(callback, {
                success: false,
                message: "Room is full!"
            });
        }

        const player = createPlayer(socket.id, name);

        room.players.push(player);
        socket.join(code);

        reply(callback, {
            success: true,
            roomCode: code
        });

        updateLobby(code, room);
        emitPlayerCards(player);

        console.log(name, "joined room:", code);
    });

    // ======================================
    // START NEXT AUCTION ROUND
    // ======================================

    socket.on("startAuction", callback => {
        const found = getRoomForPlayer(socket.id);

        if (!found) {
            return reply(callback, {
                success: false,
                message: "Room not found."
            });
        }

        const { code, room } = found;

        if (room.hostId !== socket.id) {
            return reply(callback, {
                success: false,
                message: "Only the host can start the auction."
            });
        }

        if (room.players.length < 2) {
            return reply(callback, {
                success: false,
                message: "At least 2 players are required."
            });
        }

        if (room.auction?.active) {
            return reply(callback, {
                success: false,
                message: "Auction is already running."
            });
        }

        if (room.gameFinished || room.round >= TOTAL_ROUNDS) {
            return reply(callback, {
                success: false,
                message: "The game has already finished."
            });
        }

        room.gameStarted = true;
        room.round++;

        const event = randomItem(MARKET_EVENTS);
        const selected = applyMarketEvent(room, event);

        room.auction = {
            item: selected.item,
            itemValue: selected.itemValue,
            marketEvent: event.name,
            active: true,
            currentBid: 0,
            highestBidderId: null,
            highestBidderName: null,
            doubleDownPlayerId: null,
            bluffOwnerId: null,
            timer: null
        };

        reply(callback, { success: true });

        io.to(code).emit("marketEvent", {
            name: event.name,
            description: event.description,
            round: room.round,
            totalRounds: TOTAL_ROUNDS
        });

        io.to(code).emit("auctionStarted", {
            item: room.auction.item,
            startingBid: STARTING_BID,
            duration: AUCTION_DURATION,
            round: room.round,
            totalRounds: TOTAL_ROUNDS,
            itemValue: room.auction.itemValue
        });

        room.players.forEach(player => {
            io.to(player.id).emit("itemEstimate", {
                value: room.auction.itemValue,
                isBluff: false
            });
        });

        emitAllPlayerCards(room);
        updateLobby(code, room);

        startTimer(code, room);

        console.log(`Round ${room.round} started:`, code);
    });

    // ======================================
    // PLACE BID
    // ======================================

    socket.on("placeBid", callback => {
        const found = getRoomForPlayer(socket.id);

        if (!found) {
            return reply(callback, {
                success: false,
                message: "Room not found."
            });
        }

        const { code, room, player } = found;
        const auction = room.auction;

        if (!auction || !auction.active) {
            return reply(callback, {
                success: false,
                message: "No active auction."
            });
        }

        if (Date.now() < player.frozenUntil) {
            const secondsLeft = Math.ceil(
                (player.frozenUntil - Date.now()) / 1000
            );

            return reply(callback, {
                success: false,
                message: `You are frozen! Wait ${secondsLeft} seconds.`
            });
        }

        if (auction.highestBidderId === socket.id) {
            return reply(callback, {
                success: false,
                message: "Someone else must bid before you can bid again."
            });
        }

        const nextBid = auction.currentBid === 0
            ? STARTING_BID
            : auction.currentBid + MIN_INCREMENT;

        if (player.coins < nextBid) {
            return reply(callback, {
                success: false,
                message: "Not enough coins!"
            });
        }

        auction.currentBid = nextBid;
        auction.highestBidderId = socket.id;
        auction.highestBidderName = player.name;

        io.to(code).emit("bidUpdate", {
            currentBid: auction.currentBid,
            highestBidder: player.name,
            nextBid: nextBid + MIN_INCREMENT
        });

        reply(callback, {
            success: true,
            message: "Bid placed successfully!"
        });

        console.log(player.name, "bid", nextBid);
    });

    // ======================================
    // USE CHAOS CARD
    // ======================================

    socket.on("useChaosCard", (data, callback) => {
        const found = getRoomForPlayer(socket.id);

        if (!found) {
            return reply(callback, {
                success: false,
                message: "Room not found."
            });
        }

        const { code, room, player } = found;
        const auction = room.auction;

        if (!auction || !auction.active) {
            return reply(callback, {
                success: false,
                message: "No active auction."
            });
        }

        const card = String(data?.card || "").trim();
        const targetId = String(data?.targetId || "").trim();

        const cardMap = {
            bluff: "bluff",
            freeze: "freeze",
            steal: "steal",
            double: "doubleDown"
        };

        const cardKey = cardMap[card];

        if (!cardKey) {
            return reply(callback, {
                success: false,
                message: "Invalid Chaos Card."
            });
        }

        if (!player.cards[cardKey]) {
            return reply(callback, {
                success: false,
                message: "You have already used this card."
            });
        }

        let target = null;

        if (card === "freeze" || card === "steal") {
            if (!targetId) {
                return reply(callback, {
                    success: false,
                    message: "Select an opponent first."
                });
            }

            if (targetId === socket.id) {
                return reply(callback, {
                    success: false,
                    message: "You cannot target yourself."
                });
            }

            target = room.players.find(p => p.id === targetId);

            if (!target) {
                return reply(callback, {
                    success: false,
                    message: "Opponent not found."
                });
            }
        }

        // BLUFF
        if (card === "bluff") {
            player.cards.bluff = false;
            auction.bluffOwnerId = socket.id;

            emitItemEstimates(code, room, player);

            io.to(code).emit("chaosCardUsed", {
                card: "bluff",
                player: player.name,
                message: `${player.name} activated BLUFF!`
            });

            reply(callback, {
                success: true,
                message: "Bluff activated! Opponents see a misleading value."
            });
        }

        // FREEZE
        else if (card === "freeze") {
            player.cards.freeze = false;
            target.frozenUntil = Date.now() + FREEZE_DURATION;

            io.to(target.id).emit("playerFrozen", {
                duration: FREEZE_DURATION
            });

            io.to(code).emit("chaosCardUsed", {
                card: "freeze",
                player: player.name,
                target: target.name,
                message: `${player.name} froze ${target.name}!`
            });

            setTimeout(() => {
                const stillInRoom = room.players.find(
                    p => p.id === target.id
                );

                if (stillInRoom && Date.now() >= target.frozenUntil) {
                    io.to(target.id).emit("playerUnfrozen");
                }
            }, FREEZE_DURATION + 100);

            reply(callback, {
                success: true,
                message: `${target.name} is frozen for 5 seconds!`
            });
        }

        // STEAL
        else if (card === "steal") {
            if (target.coins < STEAL_AMOUNT) {
                return reply(callback, {
                    success: false,
                    message: "Opponent does not have enough coins."
                });
            }

            if (
                auction.highestBidderId === target.id &&
                target.coins - STEAL_AMOUNT < auction.currentBid
            ) {
                return reply(callback, {
                    success: false,
                    message: "Cannot steal: opponent needs those coins for their current bid."
                });
            }

            target.coins -= STEAL_AMOUNT;
            player.coins += STEAL_AMOUNT;
            player.cards.steal = false;

            io.to(code).emit("chaosCardUsed", {
                card: "steal",
                player: player.name,
                target: target.name,
                amount: STEAL_AMOUNT,
                message: `${player.name} stole ${STEAL_AMOUNT} coins from ${target.name}!`
            });

            updateLobby(code, room);

            reply(callback, {
                success: true,
                message: `You stole ${STEAL_AMOUNT} coins from ${target.name}!`
            });
        }

        // DOUBLE DOWN
        else if (card === "double") {
            if (auction.doubleDownPlayerId) {
                return reply(callback, {
                    success: false,
                    message: "Double Down has already been activated this round."
                });
            }

            auction.doubleDownPlayerId = socket.id;
            player.cards.doubleDown = false;

            io.to(code).emit("chaosCardUsed", {
                card: "double",
                player: player.name,
                message: `${player.name} activated DOUBLE DOWN!`
            });

            reply(callback, {
                success: true,
                message: "Double Down activated! Your item score will be doubled if you win."
            });
        }

        emitPlayerCards(player);
        console.log(player.name, "used card:", card);
    });

    // ======================================
    // DISCONNECT
    // ======================================

    socket.on("disconnect", () => {
        for (const [code, room] of rooms) {
            const player = room.players.find(
                p => p.id === socket.id
            );

            if (!player) continue;

            room.players = room.players.filter(
                p => p.id !== socket.id
            );

            if (
                room.auction?.active &&
                room.auction.highestBidderId === socket.id
            ) {
                room.auction.currentBid = 0;
                room.auction.highestBidderId = null;
                room.auction.highestBidderName = null;

                io.to(code).emit("bidUpdate", {
                    currentBid: 0,
                    highestBidder: "No bids yet",
                    nextBid: STARTING_BID
                });
            }

            if (room.players.length === 0) {
                if (room.auction?.timer) {
                    clearInterval(room.auction.timer);
                }

                rooms.delete(code);
                console.log("Room deleted:", code);
            } else {
                if (room.hostId === socket.id) {
                    room.hostId = room.players[0].id;
                }

                updateLobby(code, room);
            }

            break;
        }

        console.log("Player disconnected:", socket.id);
    });
});

// ==========================================
// START SERVER
// ==========================================

server.listen(3000, () => {
    console.log("================================");
    console.log(" CHAOS AUCTION SERVER STARTED");
    console.log(" http://localhost:3000");
    console.log("================================");
});
